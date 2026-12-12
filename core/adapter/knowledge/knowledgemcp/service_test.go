package knowledgemcp

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"

	searchcommand "myai/core/application/knowledge/search/command"
	"myai/core/mcp"
	"myai/core/tool"
	"myai/core/trust"
)

func TestKnowledgeMCPScopesCallsAndHandlesCitationChanges(t *testing.T) {
	const a = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
	const b = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
	const c = "cccccccc-cccc-4ccc-8ccc-cccccccccccc"
	const chunk = "11111111-1111-4111-8111-111111111111"
	const document = "22222222-2222-4222-8222-222222222222"
	const version = "33333333-3333-4333-8333-333333333333"
	const responseChunk = `{"kb_id":"` + a + `","chunk_id":"` + chunk + `","document_id":"` + document + `","version_id":"` + version + `","revision":2,"text":"test evidence"}`
	var calls atomic.Int32
	endpoint := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var request struct {
			ID     int64  `json:"id"`
			Method string `json:"method"`
			Params struct {
				Name      string          `json:"name"`
				Arguments json.RawMessage `json:"arguments"`
			} `json:"params"`
		}
		if json.NewDecoder(r.Body).Decode(&request) != nil {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		var result string
		switch request.Method {
		case "initialize":
			result = `{"protocolVersion":"2025-06-18","serverInfo":{"name":"myai-knowledge","version":"test"}}`
		case "notifications/initialized":
			w.WriteHeader(http.StatusAccepted)
			return
		case "tools/list":
			result = `{"tools":[{"name":"list_knowledge_bases"},{"name":"list_knowledge_documents"},{"name":"search_knowledge"},{"name":"read_chunk_context"}]}`
		case "tools/call":
			calls.Add(1)
			var data string
			switch request.Params.Name {
			case "list_knowledge_bases":
				data = `{"items":[{"id":"` + a + `","name":"A"},{"id":"` + b + `","name":"B"},{"id":"` + c + `","name":"C"}]}`
			case "list_knowledge_documents":
				var input struct {
					ID     string `json:"kb_id"`
					Query  string `json:"q"`
					Cursor string `json:"cursor"`
				}
				_ = json.Unmarshal(request.Params.Arguments, &input)
				if input.ID != a || input.Query != "example" {
					t.Errorf("unexpected directory scope or query: %+v", input)
				}
				data = `{"items":[]}`
				if input.Cursor == "" {
					data = `{"items":[{"document_id":"` + document + `","title":"example","version_id":"` + version + `"}],"next_cursor":"` + document + `","truncated":true}`
				} else if input.Cursor != document {
					t.Errorf("unexpected cursor %q", input.Cursor)
				}
			case "search_knowledge":
				var input struct {
					IDs []string `json:"kb_ids"`
				}
				_ = json.Unmarshal(request.Params.Arguments, &input)
				if len(input.IDs) != 1 || input.IDs[0] != a {
					t.Errorf("unexpected search scope %v", input.IDs)
				}
				data = `{"hits":[` + responseChunk + `]}`
			case "read_chunk_context":
				var input wireCitation
				_ = json.Unmarshal(request.Params.Arguments, &input)
				if input.KBID != a || input.ChunkID != chunk || input.VersionID != version {
					t.Errorf("unexpected citation: %+v", input)
				}
				switch input.Revision {
				case 1:
					data = `{"status":"source_changed","target":` + responseChunk + `,"before":[],"after":[]}`
				case 2:
					data = `{"status":"source_changed","requery_required":true}`
				default:
					result = `{"isError":true,"structuredContent":{"error_code":"access_denied","message":"private detail"}}`
				}
			default:
				t.Errorf("unexpected tool %q", request.Params.Name)
			}
			if result == "" {
				result = `{"structuredContent":` + data + `}`
			}
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"jsonrpc": "2.0", "id": request.ID, "result": json.RawMessage(result)})
	}))
	defer endpoint.Close()
	ctx := context.Background()
	manager := mcp.NewManager(mcp.Config{Servers: []mcp.ServerConfig{{
		Name: mcp.KnowledgeServerName, URL: endpoint.URL, TrustWorkspace: t.TempDir(), Trust: &trust.Policy{Allow: true},
	}}})
	defer manager.Close()
	registry := tool.NewRegisterTools()
	if err := manager.RegisterAll(ctx, registry); err != nil {
		t.Fatal(err)
	}
	status := manager.ServerStatuses()[0]
	if status.InventoryToolCount != 4 || status.ExposedToolCount != 0 {
		t.Fatalf("knowledge tools must be host-only: %+v", status)
	}
	s, err := New(manager, []string{a, b}, "")
	if err != nil {
		t.Fatal(err)
	}
	bases, directory, err := s.ListBases(ctx)
	if err != nil || !directory || len(bases) != 2 || bases[0].ID != a || bases[1].ID != b {
		t.Fatalf("unexpected catalog: %v %v %v", bases, directory, err)
	}
	selected := []string{a}
	prior := calls.Load()
	for _, id := range []string{b, c} {
		_, searchErr := s.Search(ctx, searchcommand.Search{Text: "query", SessionKnowledgeBaseIDs: selected, KnowledgeBaseIDs: []string{id}})
		_, listErr := s.ListDocuments(ctx, selected, id, "", "")
		_, readErr := s.ReadCitation(ctx, selected, Citation{KnowledgeBaseID: id, ChunkID: chunk})
		for _, err := range []error{searchErr, listErr, readErr} {
			var denied *Error
			if !errors.As(err, &denied) || denied.Code != "access_denied" {
				t.Fatalf("expected local access denial for %s, got %v", id, err)
			}
		}
	}
	empty, err := s.Search(ctx, searchcommand.Search{Text: "no selected bases"})
	if err != nil || len(empty.Hits) != 0 || calls.Load() != prior {
		t.Fatalf("blocked and empty scopes caused calls: %v %v, calls %d", empty, err, calls.Load()-prior)
	}
	page, err := s.ListDocuments(ctx, selected, a, "example", "")
	if err != nil || page.NextCursor != document || len(page.Items) != 1 {
		t.Fatalf("unexpected document page: %+v / %v", page, err)
	}
	page, err = s.ListDocuments(ctx, selected, a, "example", page.NextCursor)
	if err != nil || page.NextCursor != "" || len(page.Items) != 0 {
		t.Fatalf("unexpected last document page: %+v / %v", page, err)
	}
	hits, err := s.Search(ctx, searchcommand.Search{Text: "query", SessionKnowledgeBaseIDs: selected, TopK: 8})
	if err != nil || len(hits.Hits) != 1 || hits.Hits[0].VersionID != version || hits.Hits[0].Revision != 2 {
		t.Fatalf("unexpected search hits: %+v / %v", hits, err)
	}
	citation := Citation{KnowledgeBaseID: a, ChunkID: chunk, VersionID: version, Revision: 1}
	revised, err := s.ReadCitation(ctx, selected, citation)
	if err != nil || revised.Status != "source_changed" || revised.Target.Revision != 2 || revised.RequeryRequired {
		t.Fatalf("unexpected revision status: %+v / %v", revised, err)
	}
	citation.Revision = 2
	replaced, err := s.ReadCitation(ctx, selected, citation)
	if err != nil || replaced.Status != "source_changed" || !replaced.RequeryRequired || replaced.Target.Text != "" {
		t.Fatalf("unexpected replacement status: %+v / %v", replaced, err)
	}
	citation.Revision = 3
	_, err = s.ReadCitation(ctx, selected, citation)
	var denied *Error
	if !errors.As(err, &denied) || denied.Code != "access_denied" || err.Error() == "private detail" {
		t.Fatalf("upstream access denial was not sanitized: %v", err)
	}
}

func TestReadSourceFallbackMapsVersionChangeAndCurrentSource(t *testing.T) {
	const kb = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
	const chunk = "11111111-1111-4111-8111-111111111111"
	const document = "22222222-2222-4222-8222-222222222222"
	const version = "33333333-3333-4333-8333-333333333333"
	var calls atomic.Int32
	endpoint := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var request struct {
			ID     int64  `json:"id"`
			Method string `json:"method"`
			Params struct {
				Name string `json:"name"`
			} `json:"params"`
		}
		if json.NewDecoder(r.Body).Decode(&request) != nil {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		var result string
		switch request.Method {
		case "initialize":
			result = `{"protocolVersion":"2025-06-18","serverInfo":{"name":"myai-knowledge","version":"test"}}`
		case "notifications/initialized":
			w.WriteHeader(http.StatusAccepted)
			return
		case "tools/list":
			result = `{"tools":[{"name":"read_source"}]}`
		case "tools/call":
			if request.Params.Name != "read_source" {
				t.Errorf("unexpected tool %q", request.Params.Name)
			}
			if calls.Add(1) == 1 {
				result = `{"isError":true,"structuredContent":{"error_code":"source_changed"}}`
			} else {
				result = `{"structuredContent":{"kb_id":"` + kb + `","chunk_id":"` + chunk + `","document_id":"` + document + `","document_title":"policy","version_id":"` + version + `","revision":2,"text":"current source"}}`
			}
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"jsonrpc": "2.0", "id": request.ID, "result": json.RawMessage(result)})
	}))
	defer endpoint.Close()
	manager := mcp.NewManager(mcp.Config{Servers: []mcp.ServerConfig{{
		Name: mcp.KnowledgeServerName, URL: endpoint.URL, TrustWorkspace: t.TempDir(), Trust: &trust.Policy{Allow: true},
	}}})
	defer manager.Close()
	if err := manager.RegisterAll(context.Background(), tool.NewRegisterTools()); err != nil {
		t.Fatal(err)
	}
	s, err := New(manager, []string{kb}, "")
	if err != nil {
		t.Fatal(err)
	}
	citation := Citation{KnowledgeBaseID: kb, ChunkID: chunk, VersionID: version, Revision: 1}
	changed, err := s.ReadCitation(context.Background(), []string{kb}, citation)
	if err != nil || changed.Status != "source_changed" || !changed.RequeryRequired {
		t.Fatalf("unexpected changed-source result: %+v / %v", changed, err)
	}
	citation.Revision = 2
	current, err := s.ReadCitation(context.Background(), []string{kb}, citation)
	if err != nil || current.Status != "current" || current.Target.Text != "current source" || current.Target.DocumentTitle != "policy" {
		t.Fatalf("unexpected current source result: %+v / %v", current, err)
	}
}
