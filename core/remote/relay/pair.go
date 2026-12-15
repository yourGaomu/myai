package relay

import (
	"crypto/rand"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"time"

	domainauthorization "myai/core/domain/authorization"
)

type pairRequest struct {
	BindCode   string `json:"bind_code"`
	ClientName string `json:"client_name"`
}

type pairResponse struct {
	UserID          string `json:"user_id"`
	DeviceID        string `json:"device_id"`
	AuthorizationID string `json:"authorization_id"`
	Role            string `json:"role"`
	ClientToken     string `json:"client_token"`
}

func (s *Server) handlePair(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	if !s.pairLimiter.allow(r.RemoteAddr, time.Now()) {
		w.Header().Set("Retry-After", "60")
		http.Error(w, "too many pair attempts; retry later", http.StatusTooManyRequests)
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 4096)
	var request pairRequest
	if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
		http.Error(w, "invalid pair request", http.StatusBadRequest)
		return
	}
	bindCode := strings.TrimSpace(request.BindCode)
	if bindCode == "" {
		http.Error(w, "bind code is empty", http.StatusBadRequest)
		return
	}
	agent, role, issuedBy := s.consumePairingCode(bindCode)
	if agent == nil {
		http.Error(w, "bind code is invalid or expired", http.StatusNotFound)
		return
	}
	clientToken, authorization, err := s.authorizeClientWithRole(agent.UserID, agent.DeviceID, request.ClientName, r.RemoteAddr, role, issuedBy)
	if err != nil {
		http.Error(w, "authorize client failed", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Type", "application/json")
	if err := json.NewEncoder(w).Encode(pairResponse{
		UserID: agent.UserID, DeviceID: agent.DeviceID, AuthorizationID: authorization.ID,
		Role: role, ClientToken: clientToken,
	}); err != nil {
		http.Error(w, "write pair response failed", http.StatusInternalServerError)
	}
}

type createPairingInviteRequest struct {
	UserID      string `json:"user_id"`
	DeviceID    string `json:"device_id"`
	ClientToken string `json:"client_token"`
	ClientName  string `json:"client_name"`
	Role        string `json:"role,omitempty"`
}

type createPairingInviteResponse struct {
	BindCode  string    `json:"bind_code"`
	Role      string    `json:"role"`
	ExpiresAt time.Time `json:"expires_at"`
}

func (s *Server) handleCreatePairingInvite(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	if !s.pairLimiter.allow(r.RemoteAddr, time.Now()) {
		w.Header().Set("Retry-After", "60")
		http.Error(w, "too many pairing invite requests; retry later", http.StatusTooManyRequests)
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 4096)
	var request createPairingInviteRequest
	if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
		http.Error(w, "invalid pairing invite request", http.StatusBadRequest)
		return
	}
	request.UserID = strings.TrimSpace(request.UserID)
	request.DeviceID = strings.TrimSpace(request.DeviceID)
	request.ClientToken = strings.TrimSpace(request.ClientToken)
	if request.ClientToken == "" {
		request.ClientToken = clientTokenFromRequest(r)
	}
	issuer, err := s.authenticateClient(request.UserID, request.DeviceID, request.ClientToken)
	if err != nil {
		http.Error(w, "client token is invalid or expired", http.StatusUnauthorized)
		return
	}
	if issuer.EffectiveRole() != domainauthorization.RoleAdmin {
		http.Error(w, "administrator authorization required", http.StatusForbidden)
		return
	}
	role := request.Role
	if role == "" {
		role = domainauthorization.RoleDevice
	}
	if role != domainauthorization.RoleDevice && role != domainauthorization.RoleAdmin {
		http.Error(w, "invalid pairing role", http.StatusBadRequest)
		return
	}
	key := agentKey(request.UserID, request.DeviceID)
	s.agentLock.Lock()
	if s.agents[key] == nil {
		s.agentLock.Unlock()
		http.Error(w, "agent is offline", http.StatusConflict)
		return
	}
	for storedHash, invite := range s.pairingInvites {
		if invite.Consumed || !time.Now().Before(invite.ExpiresAt) {
			delete(s.pairingInvites, storedHash)
		}
	}
	var code string
	var codeHash string
	for attempts := 0; attempts < 8; attempts++ {
		code, err = newPairingInviteCode()
		if err != nil {
			s.agentLock.Unlock()
			http.Error(w, "create pairing invite failed", http.StatusInternalServerError)
			return
		}
		codeHash = clientTokenHash(code)
		if s.pairingInvites[codeHash] == nil && s.bindings[codeHash] == nil {
			break
		}
		code = ""
	}
	if code == "" {
		s.agentLock.Unlock()
		http.Error(w, "create unique pairing invite failed", http.StatusInternalServerError)
		return
	}
	expiresAt := time.Now().Add(pairingInviteTTL)
	s.pairingInvites[codeHash] = &pairingInviteEntry{AgentKey: key, IssuedBy: issuer.ID, Role: role, ExpiresAt: expiresAt}
	s.agentLock.Unlock()
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Type", "application/json")
	if err := json.NewEncoder(w).Encode(createPairingInviteResponse{BindCode: code, Role: role, ExpiresAt: expiresAt}); err != nil {
		http.Error(w, "write pairing invite response failed", http.StatusInternalServerError)
	}
}

func newPairingInviteCode() (string, error) {
	const alphabet = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"
	data := make([]byte, 8)
	if _, err := rand.Read(data); err != nil {
		return "", fmt.Errorf("generate invite code: %w", err)
	}
	for i := range data {
		data[i] = alphabet[int(data[i])&31]
	}
	return string(data), nil
}
