package protocol

import (
	"encoding/base64"
	"errors"
	"fmt"
	"strings"
)

const (
	SkillManageMaxArchiveBytes  = 4 << 20
	SkillManageMaxRequestBytes  = 6 << 20
	SkillManageMaxRelativePath  = 1024
	maxSkillManageArchiveBase64 = ((SkillManageMaxArchiveBytes + 2) / 3) * 4
)

type SkillManagePayload struct {
	Action        string `json:"action"`
	Path          string `json:"path,omitempty"`
	ArchiveBase64 string `json:"archive_base64,omitempty"`
	Overwrite     bool   `json:"overwrite,omitempty"`
}

type SkillManageResultPayload struct {
	Action  string         `json:"action"`
	Root    string         `json:"root,omitempty"`
	Skills  []SkillSummary `json:"skills"`
	Count   int            `json:"count"`
	Message string         `json:"message,omitempty"`
}

func (payload SkillManagePayload) Validate() error {
	switch payload.Action {
	case "import":
		if strings.TrimSpace(payload.Path) != "" || payload.ArchiveBase64 == "" || len(payload.ArchiveBase64) > maxSkillManageArchiveBase64 {
			return errors.New("skill import requires one bounded ZIP archive")
		}
		decoded, err := base64.StdEncoding.DecodeString(payload.ArchiveBase64)
		if err != nil || len(decoded) == 0 || len(decoded) > SkillManageMaxArchiveBytes {
			return errors.New("skill import archive is invalid or too large")
		}
	case "delete":
		if strings.TrimSpace(payload.Path) == "" || len(payload.Path) > SkillManageMaxRelativePath || payload.ArchiveBase64 != "" || payload.Overwrite {
			return errors.New("skill delete requires one root-relative SKILL.md path")
		}
	default:
		return fmt.Errorf("unsupported skill management action %q", payload.Action)
	}
	return nil
}

func ValidateSkillManageMessage(message Message) error {
	if message.Type != TypeSkillManage || len(message.Payload) > SkillManageMaxRequestBytes {
		return errors.New("invalid or oversized skill management message")
	}
	payload, err := DecodePayload[SkillManagePayload](message)
	if err != nil {
		return fmt.Errorf("decode skill management request: %w", err)
	}
	return payload.Validate()
}
