package relay

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	domainauthorization "myai/core/domain/authorization"
	"myai/core/remote/protocol"
)

func TestAdminAddsDeviceWithoutReplacingCurrentAuthorization(t *testing.T) {
	s := newTestServer()
	s.registerAgent(&peer{}, "local", "pc-local", "123456", "test")
	httpServer := httptest.NewServer(s.routes())
	defer httpServer.Close()

	admin := pairTestResponse(t, httpServer, "123456")
	if admin.Role != domainauthorization.RoleAdmin || admin.AuthorizationID == "" || admin.AuthorizationID == clientTokenHash(admin.ClientToken) {
		t.Fatalf("bootstrap pairing did not create a stable admin authorization: %+v", admin)
	}
	invite := requestPairingInvite(t, httpServer, admin, http.StatusOK)
	if len(invite.BindCode) != 8 || invite.ExpiresAt.Sub(time.Now()) > pairingInviteTTL || invite.ExpiresAt.Before(time.Now()) {
		t.Fatalf("invalid invite response: %+v", invite)
	}
	if _, exists := s.pairingInvites[invite.BindCode]; exists {
		t.Fatal("Relay stored the raw invite code")
	}

	device := pairTestResponse(t, httpServer, invite.BindCode)
	if device.Role != domainauthorization.RoleDevice || device.AuthorizationID == admin.AuthorizationID || device.AuthorizationID == clientTokenHash(device.ClientToken) {
		t.Fatalf("device pairing did not create an independent device authorization: %+v", device)
	}
	deviceAuthorization, err := s.authStore.Get(context.Background(), device.AuthorizationID)
	if err != nil || deviceAuthorization.IssuedBy != admin.AuthorizationID || deviceAuthorization.TokenHash != clientTokenHash(device.ClientToken) {
		t.Fatalf("device authorization metadata mismatch: %+v %v", deviceAuthorization, err)
	}
	if !s.validateClientToken("local", "pc-local", admin.ClientToken) {
		t.Fatal("adding a device invalidated the original admin")
	}

	listed := listTestAuthorizations(t, httpServer, "local", "pc-local", admin.ClientToken, http.StatusOK)
	if len(listed.Authorizations) != 2 {
		t.Fatalf("admin sees %d authorizations, want 2", len(listed.Authorizations))
	}
	own := listTestAuthorizations(t, httpServer, "local", "pc-local", device.ClientToken, http.StatusOK)
	if len(own.Authorizations) != 1 || !own.Authorizations[0].Current || own.Authorizations[0].Role != domainauthorization.RoleDevice {
		t.Fatalf("ordinary device can see more than itself: %+v", own.Authorizations)
	}
	if status := postPairingInvite(t, httpServer, device); status != http.StatusForbidden {
		t.Fatalf("ordinary device invite status = %d, want 403", status)
	}

	revokeTestAuthorization(t, httpServer, "local", "pc-local", admin.ClientToken, device.AuthorizationID)
	if s.validateClientToken("local", "pc-local", device.ClientToken) {
		t.Fatal("revoked device retained access")
	}
	if !s.validateClientToken("local", "pc-local", admin.ClientToken) {
		t.Fatal("revoking a device invalidated the administrator")
	}
}

func TestAddingAndRevokingAnotherDevicePreservesActiveAgentRunDelivery(t *testing.T) {
	s := newTestServer()
	httpServer := httptest.NewServer(s.routes())
	defer httpServer.Close()
	wsURL := "ws" + strings.TrimPrefix(httpServer.URL, "http")

	agent := dialTestWebSocket(t, wsURL+"/ws/agent")
	defer agent.Close()
	writeAgentOnline(t, agent, "local", "pc-local", "123456")
	readTestMessage(t, agent, protocol.TypeHeartbeat)

	admin := pairTestResponse(t, httpServer, "123456")
	adminSocket := dialTestWebSocket(t, wsURL+"/ws/client")
	defer adminSocket.Close()
	writeTestMessage(t, adminSocket, protocol.Message{
		Type: protocol.TypeHeartbeat, UserID: admin.UserID, DeviceID: admin.DeviceID, ClientToken: admin.ClientToken,
	})
	readTestMessage(t, adminSocket, protocol.TypeHeartbeat)

	writeTestMessage(t, adminSocket, protocol.Message{
		Type: protocol.TypeUserMessage, RequestID: "active-agent-run", UserID: admin.UserID, DeviceID: admin.DeviceID,
		ClientToken: admin.ClientToken, SessionID: "session",
	})
	readTestMessage(t, agent, protocol.TypeUserMessage)
	readTestMessage(t, adminSocket, protocol.TypeHeartbeat)

	invite := requestPairingInvite(t, httpServer, admin, http.StatusOK)
	device := pairTestResponse(t, httpServer, invite.BindCode)
	deviceSocket := dialTestWebSocket(t, wsURL+"/ws/client")
	defer deviceSocket.Close()
	writeTestMessage(t, deviceSocket, protocol.Message{
		Type: protocol.TypeHeartbeat, UserID: device.UserID, DeviceID: device.DeviceID, ClientToken: device.ClientToken,
	})
	readTestMessage(t, deviceSocket, protocol.TypeHeartbeat)

	revokeTestAuthorization(t, httpServer, admin.UserID, admin.DeviceID, admin.ClientToken, device.AuthorizationID)
	if got := len(s.getClientConnections(admin.UserID, admin.DeviceID)); got != 1 {
		t.Fatalf("active connections after revoking the added device = %d, want original admin only", got)
	}

	for _, eventType := range []protocol.MessageType{protocol.TypeAgentRunStarted, protocol.TypeAgentRunEvent, protocol.TypeAgentRunCompleted} {
		writeTestMessage(t, agent, protocol.Message{
			Type: eventType, RequestID: "active-agent-run", UserID: admin.UserID, DeviceID: admin.DeviceID, SessionID: "session",
		})
		got := readTestMessage(t, adminSocket, eventType)
		if got.RequestID != "active-agent-run" {
			t.Fatalf("%s request id = %q, want active-agent-run", eventType, got.RequestID)
		}
	}
	writeTestMessage(t, agent, protocol.Message{
		Type: protocol.TypeAssistantDone, RequestID: "active-agent-run", UserID: admin.UserID, DeviceID: admin.DeviceID, SessionID: "session",
	})
	readTestMessage(t, adminSocket, protocol.TypeAssistantDone)
}

func TestPairingInviteIsSingleUseUnderConcurrentRedemption(t *testing.T) {
	s := newTestServer()
	s.registerAgent(&peer{}, "local", "pc-local", "123456", "test")
	httpServer := httptest.NewServer(s.routes())
	defer httpServer.Close()
	admin := pairTestResponse(t, httpServer, "123456")
	invite := requestPairingInvite(t, httpServer, admin, http.StatusOK)

	var wg sync.WaitGroup
	var mu sync.Mutex
	statuses := make([]int, 0, 8)
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			body, _ := json.Marshal(pairRequest{BindCode: invite.BindCode, ClientName: "tablet"})
			request, _ := http.NewRequest(http.MethodPost, httpServer.URL+"/pair", bytes.NewReader(body))
			response, err := httpServer.Client().Do(request)
			if err != nil {
				t.Error(err)
				return
			}
			response.Body.Close()
			mu.Lock()
			statuses = append(statuses, response.StatusCode)
			mu.Unlock()
		}()
	}
	wg.Wait()
	wins := 0
	for _, status := range statuses {
		if status == http.StatusOK {
			wins++
		} else if status != http.StatusNotFound {
			t.Fatalf("unexpected pairing status %d", status)
		}
	}
	if wins != 1 || len(statuses) != 8 {
		t.Fatalf("concurrent invite winners = %d of %d requests", wins, len(statuses))
	}
}

func TestPairingInviteExpiresAndLastAdministratorCannotBeRevoked(t *testing.T) {
	s := newTestServer()
	s.registerAgent(&peer{}, "local", "pc-local", "123456", "test")
	httpServer := httptest.NewServer(s.routes())
	defer httpServer.Close()
	admin := pairTestResponse(t, httpServer, "123456")

	code := "ABCDEFGH"
	s.pairingInvites[clientTokenHash(code)] = &pairingInviteEntry{
		AgentKey: agentKey("local", "pc-local"), IssuedBy: admin.AuthorizationID, ExpiresAt: time.Now().Add(-time.Second),
	}
	body, _ := json.Marshal(pairRequest{BindCode: code})
	response, err := httpServer.Client().Post(httpServer.URL+"/pair", "application/json", bytes.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	response.Body.Close()
	if response.StatusCode != http.StatusNotFound {
		t.Fatalf("expired invite status = %d, want 404", response.StatusCode)
	}

	request, _ := http.NewRequest(http.MethodPost, httpServer.URL+"/authorizations/revoke", strings.NewReader(fmt.Sprintf(
		`{"id":%q,"user_id":"local","device_id":"pc-local"}`, admin.AuthorizationID)))
	request.Header.Set("Authorization", "Bearer "+admin.ClientToken)
	request.Header.Set("Content-Type", "application/json")
	response, err = httpServer.Client().Do(request)
	if err != nil {
		t.Fatal(err)
	}
	response.Body.Close()
	if response.StatusCode != http.StatusConflict {
		t.Fatalf("last admin revoke status = %d, want 409", response.StatusCode)
	}
	if !s.validateClientToken("local", "pc-local", admin.ClientToken) {
		t.Fatal("last admin was revoked")
	}
}

func requestPairingInvite(t *testing.T, server *httptest.Server, admin pairResponse, expectedStatus int) createPairingInviteResponse {
	t.Helper()
	body, _ := json.Marshal(createPairingInviteRequest{UserID: admin.UserID, DeviceID: admin.DeviceID, ClientName: "admin"})
	request, _ := http.NewRequest(http.MethodPost, server.URL+"/pairing/invites", bytes.NewReader(body))
	request.Header.Set("Authorization", "Bearer "+admin.ClientToken)
	request.Header.Set("Content-Type", "application/json")
	response, err := server.Client().Do(request)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	if response.StatusCode != expectedStatus {
		t.Fatalf("create invite status = %d, want %d", response.StatusCode, expectedStatus)
	}
	if expectedStatus != http.StatusOK {
		return createPairingInviteResponse{}
	}
	var invite createPairingInviteResponse
	if err := json.NewDecoder(response.Body).Decode(&invite); err != nil {
		t.Fatal(err)
	}
	return invite
}

func postPairingInvite(t *testing.T, server *httptest.Server, device pairResponse) int {
	t.Helper()
	body, _ := json.Marshal(createPairingInviteRequest{UserID: device.UserID, DeviceID: device.DeviceID})
	request, _ := http.NewRequest(http.MethodPost, server.URL+"/pairing/invites", bytes.NewReader(body))
	request.Header.Set("Authorization", "Bearer "+device.ClientToken)
	request.Header.Set("Content-Type", "application/json")
	response, err := server.Client().Do(request)
	if err != nil {
		t.Fatal(err)
	}
	response.Body.Close()
	return response.StatusCode
}
