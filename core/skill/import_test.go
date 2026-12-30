package skill

import (
	"archive/zip"
	"bytes"
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func makeSkillZIP(t *testing.T, entries map[string]string) []byte {
	t.Helper()
	var buffer bytes.Buffer
	writer := zip.NewWriter(&buffer)
	for name, content := range entries {
		entry, err := writer.Create(name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := entry.Write([]byte(content)); err != nil {
			t.Fatal(err)
		}
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	return buffer.Bytes()
}

func TestImportZIPInstallsOneSkillAndSupportsReplacement(t *testing.T) {
	root := filepath.Join(t.TempDir(), "skills")
	archive := makeSkillZIP(t, map[string]string{
		"go-review/SKILL.md":                "---\nname: Go Review\ndescription: Review Go changes\ntriggers: [go review]\n---\nCheck error handling.",
		"go-review/references/checklist.md": "Review checklist.",
	})

	name, err := ImportZIP(root, archive, false)
	if err != nil {
		t.Fatal(err)
	}
	if name != "go-review" {
		t.Fatalf("unexpected installed directory %q", name)
	}
	manager := NewManager(root)
	if err := manager.Reload(context.Background()); err != nil {
		t.Fatal(err)
	}
	items := manager.List()
	if len(items) != 1 || items[0].Name != "Go Review" || !strings.Contains(items[0].Content, "Check error handling.") {
		t.Fatalf("unexpected installed skill: %#v", items)
	}
	if _, err := ImportZIP(root, archive, false); err == nil || !strings.Contains(err.Error(), "already exists") {
		t.Fatalf("expected overwrite confirmation, got %v", err)
	}
	updated := makeSkillZIP(t, map[string]string{"go-review/SKILL.md": "# Go Review\nUpdated instructions."})
	if _, err := ImportZIP(root, updated, true); err != nil {
		t.Fatal(err)
	}
	if err := manager.Reload(context.Background()); err != nil {
		t.Fatal(err)
	}
	if got := manager.List()[0].Content; !strings.Contains(got, "Updated instructions") {
		t.Fatalf("replacement was not installed: %q", got)
	}
}

func TestImportZIPRejectsUnsafeAndInvalidArchives(t *testing.T) {
	for _, tc := range []struct {
		name    string
		archive []byte
	}{
		{name: "traversal", archive: makeSkillZIP(t, map[string]string{"../escape": "bad", "skill/SKILL.md": "instructions"})},
		{name: "multiple skills", archive: makeSkillZIP(t, map[string]string{"first/SKILL.md": "one", "second/SKILL.md": "two"})},
		{name: "nested skill", archive: makeSkillZIP(t, map[string]string{"skill/SKILL.md": "one", "skill/references/other/SKILL.md": "two"})},
		{name: "no skill", archive: makeSkillZIP(t, map[string]string{"README.md": "not a skill"})},
		{name: "empty skill", archive: makeSkillZIP(t, map[string]string{"skill/SKILL.md": ""})},
		{name: "not zip", archive: []byte("not a zip")},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if _, err := ImportZIP(filepath.Join(t.TempDir(), "skills"), tc.archive, false); err == nil {
				t.Fatal("expected archive to be rejected")
			}
		})
	}
}

func TestImportZIPRejectsSymlinkEntries(t *testing.T) {
	var buffer bytes.Buffer
	writer := zip.NewWriter(&buffer)
	header := &zip.FileHeader{Name: "skill/link"}
	header.SetMode(os.ModeSymlink | 0o777)
	entry, err := writer.CreateHeader(header)
	if err != nil {
		t.Fatal(err)
	}
	_, _ = entry.Write([]byte("../../outside"))
	entry, err = writer.Create("skill/SKILL.md")
	if err != nil {
		t.Fatal(err)
	}
	_, _ = entry.Write([]byte("Instructions."))
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	if _, err := ImportZIP(filepath.Join(t.TempDir(), "skills"), buffer.Bytes(), false); err == nil || !strings.Contains(err.Error(), "regular file or directory") {
		t.Fatalf("expected symlink entry to be rejected, got %v", err)
	}
}

func TestRemoveSkillRequiresSafeRootRelativeSkillPath(t *testing.T) {
	root := t.TempDir()
	writeSkill(t, root, "safe", "# Safe\nInstructions.")
	for _, path := range []string{"../outside/SKILL.md", filepath.Join(root, "safe", "SKILL.md"), "safe\\SKILL.md", "safe/README.md"} {
		if err := RemoveSkill(root, path); err == nil {
			t.Errorf("expected unsafe path %q to be rejected", path)
		}
	}
	if err := RemoveSkill(root, "safe/SKILL.md"); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(root, "safe")); !os.IsNotExist(err) {
		t.Fatalf("skill directory remains after removal: %v", err)
	}
}

func TestImportZIPRootLayoutUsesSkillMetadataName(t *testing.T) {
	root := filepath.Join(t.TempDir(), "skills")
	archive := makeSkillZIP(t, map[string]string{
		"SKILL.md":                "---\nname: Design Review\n---\nReview the design.",
		"references/checklist.md": "Checklist.",
	})
	name, err := ImportZIP(root, archive, false)
	if err != nil {
		t.Fatal(err)
	}
	if name != "Design-Review" {
		t.Fatalf("unexpected metadata-derived directory name %q", name)
	}
	if _, err := os.Stat(filepath.Join(root, name, "references", "checklist.md")); err != nil {
		t.Fatal(err)
	}
}

func TestImportZIPKeepsExistingSkillWhenReplacementIsInvalid(t *testing.T) {
	root := filepath.Join(t.TempDir(), "skills")
	valid := makeSkillZIP(t, map[string]string{"safe/SKILL.md": "# Safe\nOriginal instructions."})
	if _, err := ImportZIP(root, valid, false); err != nil {
		t.Fatal(err)
	}
	invalid := makeSkillZIP(t, map[string]string{"safe/SKILL.md": ""})
	if _, err := ImportZIP(root, invalid, true); err == nil {
		t.Fatal("expected invalid replacement to fail")
	}
	content, err := os.ReadFile(filepath.Join(root, "safe", "SKILL.md"))
	if err != nil || !strings.Contains(string(content), "Original instructions") {
		t.Fatalf("invalid replacement changed installed skill: content=%q err=%v", content, err)
	}
}
