package skill

import (
	"archive/zip"
	"bytes"
	"errors"
	"fmt"
	"io"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"strings"
)

const (
	MaxImportArchiveBytes = 4 << 20
	maxImportFiles        = 256
	maxImportExpandedSize = 32 << 20
	maxImportEntrySize    = 16 << 20
)

var skillDirectoryName = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$`)

// ImportZIP safely installs one Skill package from a ZIP archive. The archive
// may contain either SKILL.md at its root or one enclosing skill directory.
// It never executes files from the archive.
func ImportZIP(root string, archive []byte, overwrite bool) (string, error) {
	root = strings.TrimSpace(root)
	if root == "" {
		return "", errors.New("skill root is empty")
	}
	if len(archive) == 0 || len(archive) > MaxImportArchiveBytes {
		return "", fmt.Errorf("skill ZIP must be between 1 byte and %d bytes", MaxImportArchiveBytes)
	}

	reader, err := zip.NewReader(bytes.NewReader(archive), int64(len(archive)))
	if err != nil {
		return "", fmt.Errorf("invalid skill ZIP: %w", err)
	}
	if len(reader.File) == 0 || len(reader.File) > maxImportFiles {
		return "", fmt.Errorf("skill ZIP must contain between 1 and %d entries", maxImportFiles)
	}

	files := make(map[string]*zip.File, len(reader.File))
	directories := make(map[string]bool, len(reader.File))
	var packageRoot string
	var skillPath string
	var expandedSize uint64
	for _, file := range reader.File {
		name, isDir, err := cleanZipEntry(file)
		if err != nil {
			return "", err
		}
		if _, exists := files[name]; exists {
			return "", fmt.Errorf("skill ZIP contains duplicate path %q", name)
		}
		files[name] = file
		directories[name] = isDir
		if file.UncompressedSize64 > maxImportEntrySize {
			return "", fmt.Errorf("skill ZIP entry %q is too large", name)
		}
		expandedSize += file.UncompressedSize64
		if expandedSize > maxImportExpandedSize {
			return "", fmt.Errorf("skill ZIP expands beyond %d bytes", maxImportExpandedSize)
		}
		if isDir {
			continue
		}

		if path.Base(name) != skillFileName {
			continue
		}
		if name == skillFileName {
			if skillPath != "" {
				return "", errors.New("skill ZIP must contain exactly one top-level SKILL.md")
			}
			skillPath = name
			packageRoot = ""
			continue
		}
		parts := strings.Split(name, "/")
		if len(parts) != 2 {
			return "", fmt.Errorf("skill ZIP contains a nested SKILL.md at %q", name)
		}
		if skillPath != "" {
			return "", errors.New("skill ZIP must contain exactly one top-level SKILL.md")
		}
		skillPath = name
		packageRoot = parts[0]
	}
	if skillPath == "" {
		return "", errors.New("skill ZIP must contain SKILL.md at its root or one folder below it")
	}
	for name := range files {
		if packageRoot != "" && name != packageRoot && !strings.HasPrefix(name, packageRoot+"/") {
			return "", fmt.Errorf("skill ZIP contains files outside package directory %q", packageRoot)
		}
	}

	name := packageRoot
	if name == "" {
		name = "imported-skill"
	}
	name = safeSkillDirectoryName(name)
	if name == "" {
		return "", errors.New("skill package directory must use letters, numbers, dots, underscores or hyphens")
	}

	root, err = filepath.Abs(filepath.Clean(root))
	if err != nil {
		return "", err
	}
	parent := filepath.Dir(root)
	if err := os.MkdirAll(parent, 0o755); err != nil {
		return "", fmt.Errorf("create skill parent directory: %w", err)
	}
	if err := os.MkdirAll(root, 0o755); err != nil {
		return "", fmt.Errorf("create skill root: %w", err)
	}
	rootInfo, err := os.Lstat(root)
	if err != nil || !rootInfo.IsDir() || rootInfo.Mode()&os.ModeSymlink != 0 {
		return "", errors.New("skill root must be a real directory")
	}

	// Stage on the skill volume itself so the final rename stays atomic even
	// when root is a dedicated mount (for example, a Docker named volume).
	stage, err := os.MkdirTemp(root, ".myai-skill-stage-")
	if err != nil {
		return "", fmt.Errorf("create skill staging directory: %w", err)
	}
	defer os.RemoveAll(stage)

	var written uint64
	for entryName, file := range files {
		if directories[entryName] {
			continue
		}
		rel := entryName
		if packageRoot != "" {
			if entryName == packageRoot {
				continue
			}
			rel = strings.TrimPrefix(entryName, packageRoot+"/")
		}
		if rel == "" {
			continue
		}
		target := filepath.Join(stage, filepath.FromSlash(rel))
		if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
			return "", fmt.Errorf("create skill file directory: %w", err)
		}
		source, err := file.Open()
		if err != nil {
			return "", fmt.Errorf("open skill ZIP entry %q: %w", entryName, err)
		}
		output, err := os.OpenFile(target, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o644)
		if err != nil {
			_ = source.Close()
			return "", fmt.Errorf("create skill file %q: %w", rel, err)
		}
		copied, copyErr := io.Copy(output, io.LimitReader(source, int64(file.UncompressedSize64)+1))
		closeOutErr := output.Close()
		closeInErr := source.Close()
		if copyErr != nil {
			return "", fmt.Errorf("extract skill file %q: %w", rel, copyErr)
		}
		if closeOutErr != nil {
			return "", fmt.Errorf("finish skill file %q: %w", rel, closeOutErr)
		}
		if closeInErr != nil {
			return "", fmt.Errorf("close skill ZIP entry %q: %w", entryName, closeInErr)
		}
		if uint64(copied) != file.UncompressedSize64 {
			return "", fmt.Errorf("skill ZIP entry %q has an invalid expanded size", entryName)
		}
		written += uint64(copied)
		if written > maxImportExpandedSize {
			return "", fmt.Errorf("skill ZIP expands beyond %d bytes", maxImportExpandedSize)
		}
	}

	installed, err := readSkill(stage, filepath.Join(stage, skillFileName))
	if err != nil {
		return "", fmt.Errorf("validate skill instructions: %w", err)
	}
	if strings.TrimSpace(installed.Content) == "" {
		return "", errors.New("skill SKILL.md is empty")
	}
	if packageRoot == "" {
		if candidate := safeSkillDirectoryName(installed.Name); candidate != "" && candidate != filepath.Base(stage) {
			name = candidate
		}
	}

	destination := filepath.Join(root, name)
	if info, err := os.Lstat(destination); err == nil {
		if info.Mode()&os.ModeSymlink != 0 || !info.IsDir() {
			return "", fmt.Errorf("skill destination %q is not a directory", name)
		}
		if !overwrite {
			return "", fmt.Errorf("skill %q already exists; confirm replacement to overwrite it", name)
		}
	} else if !errors.Is(err, os.ErrNotExist) {
		return "", err
	}

	backup := ""
	if _, err := os.Lstat(destination); err == nil {
		backup, err = unusedSiblingPath(root, ".myai-skill-backup-")
		if err != nil {
			return "", err
		}
		if err := os.Rename(destination, backup); err != nil {
			return "", fmt.Errorf("move previous skill aside: %w", err)
		}
	}
	if err := os.Rename(stage, destination); err != nil {
		if backup != "" {
			_ = os.Rename(backup, destination)
		}
		return "", fmt.Errorf("install skill: %w", err)
	}
	if backup != "" {
		_ = os.RemoveAll(backup)
	}
	return name, nil
}

// RemoveSkill removes the skill directory identified by its root-relative
// SKILL.md path. It refuses absolute paths, traversal, and symlinked targets.
func RemoveSkill(root, relativeSkillPath string) error {
	root = strings.TrimSpace(root)
	relativeSkillPath = strings.TrimSpace(relativeSkillPath)
	if root == "" || relativeSkillPath == "" || filepath.IsAbs(relativeSkillPath) || strings.Contains(relativeSkillPath, "\\") {
		return errors.New("skill path must be a root-relative SKILL.md path")
	}
	rel := filepath.Clean(filepath.FromSlash(relativeSkillPath))
	if rel == "." || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) || filepath.Base(rel) != skillFileName {
		return errors.New("skill path must identify SKILL.md inside the skill root")
	}
	root, err := filepath.Abs(filepath.Clean(root))
	if err != nil {
		return err
	}
	target := filepath.Join(root, rel)
	parent := filepath.Dir(target)
	inside, err := filepath.Rel(root, parent)
	if err != nil || inside == ".." || strings.HasPrefix(inside, ".."+string(filepath.Separator)) || filepath.IsAbs(inside) || inside == "." {
		return errors.New("skill path must identify a skill folder inside the skill root")
	}
	rootInfo, err := os.Lstat(root)
	if err != nil {
		return err
	}
	if !rootInfo.IsDir() || rootInfo.Mode()&os.ModeSymlink != 0 {
		return errors.New("skill root must be a real directory")
	}
	parentInfo, err := os.Lstat(parent)
	if err != nil {
		return err
	}
	if !parentInfo.IsDir() || parentInfo.Mode()&os.ModeSymlink != 0 {
		return errors.New("skill directory must be a real directory")
	}
	relativeParent, err := filepath.Rel(root, parent)
	if err != nil {
		return err
	}
	current := root
	for _, segment := range strings.Split(filepath.ToSlash(relativeParent), "/") {
		if segment == "." || segment == "" {
			continue
		}
		current = filepath.Join(current, filepath.FromSlash(segment))
		info, err := os.Lstat(current)
		if err != nil {
			return err
		}
		if !info.IsDir() || info.Mode()&os.ModeSymlink != 0 {
			return errors.New("skill path traverses a non-directory or symlink")
		}
	}
	fileInfo, err := os.Lstat(target)
	if err != nil {
		return err
	}
	if !fileInfo.Mode().IsRegular() {
		return errors.New("skill instructions must be a regular file")
	}
	if err := os.RemoveAll(parent); err != nil {
		return fmt.Errorf("remove skill directory: %w", err)
	}
	return nil
}

func cleanZipEntry(file *zip.File) (string, bool, error) {
	name := file.Name
	if name == "" || strings.ContainsRune(name, '\x00') || strings.Contains(name, "\\") || path.IsAbs(name) || len(name) > 512 {
		return "", false, fmt.Errorf("skill ZIP contains an invalid path %q", name)
	}
	trimmed := strings.TrimSuffix(name, "/")
	if trimmed == "" {
		return "", false, errors.New("skill ZIP contains an empty path")
	}
	for _, part := range strings.Split(trimmed, "/") {
		if part == ".." {
			return "", false, fmt.Errorf("skill ZIP path %q escapes the archive root", name)
		}
	}
	cleaned := path.Clean(trimmed)
	if cleaned == "." || cleaned == ".." || strings.HasPrefix(cleaned, "../") || strings.Contains(strings.Split(cleaned, "/")[0], ":") {
		return "", false, fmt.Errorf("skill ZIP path %q escapes the archive root", name)
	}
	mode := file.Mode()
	isDir := mode.IsDir() || strings.HasSuffix(name, "/")
	if mode&os.ModeSymlink != 0 || (!isDir && !mode.IsRegular()) {
		return "", false, fmt.Errorf("skill ZIP entry %q is not a regular file or directory", name)
	}
	return cleaned, isDir, nil
}

func safeSkillDirectoryName(value string) string {
	value = strings.TrimSpace(value)
	value = strings.ReplaceAll(value, " ", "-")
	if !skillDirectoryName.MatchString(value) || strings.Contains(value, "..") || strings.HasPrefix(value, ".") {
		return ""
	}
	return value
}

func unusedSiblingPath(parent, prefix string) (string, error) {
	path, err := os.MkdirTemp(parent, prefix)
	if err != nil {
		return "", err
	}
	if err := os.Remove(path); err != nil {
		return "", err
	}
	return path, nil
}
