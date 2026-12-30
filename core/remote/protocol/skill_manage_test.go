package protocol

import (
	"encoding/base64"
	"strings"
	"testing"
)

func TestSkillManagePayloadValidation(t *testing.T) {
	validArchive := base64.StdEncoding.EncodeToString([]byte("zip-bytes"))
	for _, tc := range []struct {
		name    string
		payload SkillManagePayload
		valid   bool
	}{
		{name: "import", payload: SkillManagePayload{Action: "import", ArchiveBase64: validArchive}, valid: true},
		{name: "replace", payload: SkillManagePayload{Action: "import", ArchiveBase64: validArchive, Overwrite: true}, valid: true},
		{name: "delete", payload: SkillManagePayload{Action: "delete", Path: "go-review/SKILL.md"}, valid: true},
		{name: "unknown action", payload: SkillManagePayload{Action: "run"}},
		{name: "missing archive", payload: SkillManagePayload{Action: "import"}},
		{name: "invalid archive encoding", payload: SkillManagePayload{Action: "import", ArchiveBase64: "%%%"}},
		{name: "path with import", payload: SkillManagePayload{Action: "import", ArchiveBase64: validArchive, Path: "x/SKILL.md"}},
		{name: "missing delete path", payload: SkillManagePayload{Action: "delete"}},
		{name: "delete archive", payload: SkillManagePayload{Action: "delete", Path: "x/SKILL.md", ArchiveBase64: validArchive}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			err := tc.payload.Validate()
			if (err == nil) != tc.valid {
				t.Fatalf("Validate() error = %v, valid=%v", err, tc.valid)
			}
		})
	}
}

func TestValidateSkillManageMessageBoundsRequest(t *testing.T) {
	message := Message{Type: TypeSkillManage, Payload: []byte(`{"action":"delete","path":"skill/SKILL.md"}`)}
	if err := ValidateSkillManageMessage(message); err != nil {
		t.Fatal(err)
	}
	message.Payload = []byte(`{"action":"delete","path":"` + strings.Repeat("x", SkillManageMaxRequestBytes) + `"}`)
	if err := ValidateSkillManageMessage(message); err == nil {
		t.Fatal("expected oversized request to be rejected")
	}
}
