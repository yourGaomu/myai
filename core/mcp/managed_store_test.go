package mcp

import (
	"path/filepath"
	"testing"
)

func TestManagedStoreCRUDKeepsCredentialsPrivateToStore(t *testing.T) {
	store := &ManagedStore{path: filepath.Join(t.TempDir(), "mcp.json")}
	server := ManagedServer{
		Name: "demo", URL: "https://example.test/mcp", Headers: map[string]string{"Authorization": "Bearer secret"},
		Permission: "read", TimeoutSeconds: 15,
	}
	if err := store.Upsert(server); err != nil {
		t.Fatal(err)
	}
	items, err := store.List()
	if err != nil || len(items) != 1 || items[0].Headers["Authorization"] != "Bearer secret" {
		t.Fatalf("unexpected managed MCP list: %#v, %v", items, err)
	}
	items[0].Headers["Authorization"] = "changed"
	again, err := store.List()
	if err != nil || again[0].Headers["Authorization"] != "Bearer secret" {
		t.Fatalf("store leaked mutable header map: %#v, %v", again, err)
	}
	if err := store.SetEnabled("demo", false); err != nil {
		t.Fatal(err)
	}
	again, err = store.List()
	if err != nil || !again[0].Disabled {
		t.Fatalf("managed MCP was not disabled: %#v, %v", again, err)
	}
	if err := store.Delete("demo"); err != nil {
		t.Fatal(err)
	}
	again, err = store.List()
	if err != nil || len(again) != 0 {
		t.Fatalf("managed MCP was not deleted: %#v, %v", again, err)
	}
}

func TestValidateManagedServerRejectsUnsafeEndpointsAndHeaders(t *testing.T) {
	bad := []ManagedServer{
		{Name: "demo", URL: "file:///tmp/mcp"},
		{Name: "demo", URL: "https://example.test/mcp#secret"},
		{Name: "demo", URL: "https://example.test/mcp", Headers: map[string]string{"Content-Type": "x"}},
	}
	for _, server := range bad {
		if err := validateManagedServer(server); err == nil {
			t.Fatalf("expected validation failure for %#v", server)
		}
	}
}
