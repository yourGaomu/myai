package agent

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"

	"myai/core/remote/protocol"
	"myai/core/skill"
)

type skillManageTestFacade struct {
	ChatFacade
	root string
}

func (f skillManageTestFacade) SkillRoot() string { return f.root }

func (f skillManageTestFacade) ReloadSkills(ctx context.Context, _ string) ([]skill.Skill, error) {
	manager := skill.NewManager(f.root)
	if err := manager.Reload(ctx); err != nil {
		return nil, err
	}
	return manager.List(), nil
}

func skillManageTestZIP(t *testing.T) []byte {
	t.Helper()
	var buffer bytes.Buffer
	writer := zip.NewWriter(&buffer)
	entry, err := writer.Create("quality-review/SKILL.md")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := entry.Write([]byte("# Quality Review\nCheck the changed behavior.")); err != nil {
		t.Fatal(err)
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	return buffer.Bytes()
}

func TestSkillManageImportAndDeleteReloadCatalog(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	root := filepath.Join(t.TempDir(), "skills")
	a := &Agent{chatService: skillManageTestFacade{root: root}}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		conn, err := (&websocket.Upgrader{}).Upgrade(w, r, nil)
		if err != nil {
			return
		}
		defer conn.Close()
		a.readLoop(ctx, conn, make(chan error, 1))
	}))
	defer server.Close()
	conn, _, err := websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(server.URL, "http"), nil)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	_ = conn.SetReadDeadline(time.Now().Add(5 * time.Second))

	archive := base64.StdEncoding.EncodeToString(skillManageTestZIP(t))
	writeSkillManageRequest(t, conn, "import", protocol.SkillManagePayload{Action: "import", ArchiveBase64: archive})
	result := readSkillManageResult(t, conn, "import")
	if result.Action != "import" || result.Count != 1 || len(result.Skills) != 1 || result.Skills[0].Path != "quality-review/SKILL.md" {
		t.Fatalf("unexpected import response: %#v", result)
	}
	if content, err := os.ReadFile(filepath.Join(root, "quality-review", "SKILL.md")); err != nil || !strings.Contains(string(content), "Check the changed behavior") {
		t.Fatalf("skill was not installed: content=%q err=%v", content, err)
	}

	writeSkillManageRequest(t, conn, "delete", protocol.SkillManagePayload{Action: "delete", Path: result.Skills[0].Path})
	deleted := readSkillManageResult(t, conn, "delete")
	if deleted.Action != "delete" || deleted.Count != 0 || len(deleted.Skills) != 0 {
		t.Fatalf("unexpected delete response: %#v", deleted)
	}
	if _, err := os.Stat(filepath.Join(root, "quality-review")); !os.IsNotExist(err) {
		t.Fatalf("skill directory remains: %v", err)
	}
}

func writeSkillManageRequest(t *testing.T, conn *websocket.Conn, requestID string, payload protocol.SkillManagePayload) {
	t.Helper()
	encoded, err := json.Marshal(payload)
	if err != nil {
		t.Fatal(err)
	}
	if err := conn.WriteJSON(protocol.Message{Type: protocol.TypeSkillManage, RequestID: requestID, Payload: encoded}); err != nil {
		t.Fatal(err)
	}
}

func readSkillManageResult(t *testing.T, conn *websocket.Conn, requestID string) protocol.SkillManageResultPayload {
	t.Helper()
	var message protocol.Message
	if err := conn.ReadJSON(&message); err != nil {
		t.Fatal(err)
	}
	if message.Type != protocol.TypeSkillManageResult || message.RequestID != requestID {
		t.Fatalf("unexpected skill management reply: %#v", message)
	}
	payload, err := protocol.DecodePayload[protocol.SkillManageResultPayload](message)
	if err != nil {
		t.Fatal(err)
	}
	return payload
}
