package core

import (
	"path/filepath"
	"testing"
)

func TestPersistentAgentRunOwnerIDIsStablePerJournal(t *testing.T) {
	configRoot := t.TempDir()
	firstJournal := filepath.Join(t.TempDir(), "outbox.db")
	ownerA, err := persistentAgentRunOwnerID(configRoot, firstJournal)
	if err != nil {
		t.Fatal(err)
	}
	restartedOwnerA, err := persistentAgentRunOwnerID(configRoot, firstJournal)
	if err != nil {
		t.Fatal(err)
	}
	if ownerA == "" || ownerA != restartedOwnerA {
		t.Fatalf("owner identity did not persist: first=%q restart=%q", ownerA, restartedOwnerA)
	}
	ownerB, err := persistentAgentRunOwnerID(configRoot, filepath.Join(t.TempDir(), "other.db"))
	if err != nil {
		t.Fatal(err)
	}
	if ownerB == ownerA {
		t.Fatal("different persistence journals shared an owner identity")
	}
}
