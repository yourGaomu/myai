package service

import (
	"context"
	mem "myai/core/adapter/persistence/memory/agentrun"
	runs "myai/core/application/agentrun/service"
	command "myai/core/application/chat/generation/command"
	result "myai/core/application/chat/generation/result"
	"myai/core/session"
	"testing"
)

type reviewPanickingGenerator struct{}

func (reviewPanickingGenerator) Generate(context.Context, command.AssistantGeneration) (result.GenerationResponse, error) {
	panic("synthetic generation failure")
}
func TestReviewPanicRunStatus(t *testing.T) {
	ctx := context.Background()
	r := mem.New()
	s := TaskService{RequestIDs: taskRequestIDStub{}, Generator: reviewPanickingGenerator{}, Runs: runs.CommandService{Repository: r, IDs: &runStreamIDs{}}}
	_, failure := s.Generate(ctx, command.GenerationTask{Session: &session.Session{ID: "s"}, Reason: "user request"})
	list, err := r.ListRuns(ctx, "s", 2)
	if err != nil || len(list) != 1 {
		t.Fatalf("runs=%d err=%v", len(list), err)
	}
	events, err := r.ListEvents(ctx, []string{list[0].ID})
	if err != nil || len(events) != 1 {
		t.Fatalf("events=%d err=%v", len(events), err)
	}
	if failure == nil || list[0].Status != "failed" || events[0].Type != "failed" {
		t.Fatalf("panic did not return an error and failed terminal event: %v %+v", failure, list[0])
	}
}
