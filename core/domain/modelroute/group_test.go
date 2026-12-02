package modelroute

import "testing"

func TestGroupValidationAndSelectionID(t *testing.T) {
	group := Normalize(Group{ID: "coding", Name: "Coding", Members: []string{"gpt", "claude"}})
	if err := group.Validate(); err != nil {
		t.Fatalf("default group should be valid: %v", err)
	}
	if group.Strategy != StrategyPerTurnFixed || group.SelectionID() != "group/coding" {
		t.Fatalf("unexpected normalized group: %+v", group)
	}
	if got, ok := ParseSelectionID(group.SelectionID()); !ok || got != "coding" {
		t.Fatalf("failed to parse group selection: id=%q ok=%v", got, ok)
	}
	for _, invalid := range []Group{
		{ID: "bad/id", Name: "Bad", Members: []string{"gpt"}},
		{ID: "empty", Name: "Empty"},
		{ID: "duplicate", Name: "Duplicate", Members: []string{"gpt", "gpt"}},
		{ID: "nested", Name: "Nested", Members: []string{"group/other"}},
	} {
		if err := invalid.Validate(); err == nil {
			t.Errorf("expected validation error for %+v", invalid)
		}
	}
}

func TestStagedGroupRequiresRoleModelsFromItsMembers(t *testing.T) {
	valid := Group{
		ID: "staged", Name: "Staged", Strategy: StrategyStaged,
		Members:        []string{"planner", "executor", "backup"},
		PlannerModelID: "planner", PlannerFallbacks: []string{"backup"},
		ExecutorModelID: "executor", ExecutorFallbacks: []string{"backup"},
	}
	if err := valid.Validate(); err != nil {
		t.Fatalf("valid staged group rejected: %v", err)
	}
	invalid := valid
	invalid.ExecutorModelID = "outside-group"
	if err := invalid.Validate(); err == nil {
		t.Fatal("staged role model outside the group was accepted")
	}
}
