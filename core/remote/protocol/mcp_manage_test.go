package protocol

import "testing"

func TestMCPManagePayloadValidation(t *testing.T) {
	valid := MCPManagePayload{Action: "save", Server: &MCPManagedServerInput{
		Name: "knowledge", URL: "https://example.test/mcp", Authentication: "bearer", APIKey: "secret", Enabled: true,
	}}
	if err := valid.Validate(); err != nil {
		t.Fatal(err)
	}
	invalid := []MCPManagePayload{
		{Action: "unknown"},
		{Action: "save", Server: &MCPManagedServerInput{Name: "bad", URL: "http://example.test", Authentication: "bearer"}},
		{Action: "set_enabled", Name: "demo"},
		{Action: "delete"},
	}
	for _, payload := range invalid {
		if err := payload.Validate(); err == nil {
			t.Fatalf("expected validation failure for %#v", payload)
		}
	}
}
