package service_test

import (
	"context"
	"errors"
	"fmt"
	"testing"
	"time"

	agentrunmemory "myai/core/adapter/persistence/memory/agentrun"
	agentruncommand "myai/core/application/agentrun/command"
	agentrunquery "myai/core/application/agentrun/query"
	agentrunservice "myai/core/application/agentrun/service"
	domainagentrun "myai/core/domain/agentrun"
	agentrunport "myai/core/port/agentrun"
)

func TestCommandAndQueryServicesPreserveRunTimeline(t *testing.T) {
	repository := agentrunmemory.New()
	clock := time.Date(2026, 7, 31, 1, 2, 3, 0, time.UTC)
	commands := agentrunservice.CommandService{Repository: repository, IDs: &sequenceIDs{}, Now: func() time.Time { return clock }}
	queries := agentrunservice.QueryService{Repository: repository}

	run, err := commands.Start(context.Background(), agentruncommand.Start{
		RequestID: "request-1", SessionID: "session-1", Kind: domainagentrun.KindPlan,
		Title: "Execute plan", TotalSteps: 2,
	})
	if err != nil {
		t.Fatalf("start run: %v", err)
	}
	first, err := commands.Append(context.Background(), agentruncommand.Append{
		RunID: run.ID, Type: domainagentrun.EventTypeReasoning, Content: "inspect",
	})
	if err != nil {
		t.Fatalf("append first event: %v", err)
	}
	second, err := commands.Append(context.Background(), agentruncommand.Append{
		RunID: run.ID, Type: domainagentrun.EventTypePlanUpdate, CurrentStep: 1, TotalSteps: 2,
	})
	if err != nil {
		t.Fatalf("append second event: %v", err)
	}
	finished, err := commands.Finish(context.Background(), agentruncommand.Finish{
		RunID: run.ID, Status: domainagentrun.StatusSucceeded, CurrentStep: 2, TotalSteps: 2,
	})
	if err != nil {
		t.Fatalf("finish run: %v", err)
	}
	if first.Sequence != 1 || second.Sequence != 2 || finished.LastSequence != 3 {
		t.Fatalf("unexpected sequence state: first=%d second=%d last=%d", first.Sequence, second.Sequence, finished.LastSequence)
	}

	snapshots, err := queries.ListSessionRuns(context.Background(), agentrunquery.ListSessionRuns{SessionID: "session-1", Limit: 10})
	if err != nil {
		t.Fatalf("list runs: %v", err)
	}
	if len(snapshots) != 1 || len(snapshots[0].Events) != 3 {
		t.Fatalf("unexpected snapshots: %#v", snapshots)
	}
	if snapshots[0].Run.Status != domainagentrun.StatusSucceeded || snapshots[0].Events[2].Type != domainagentrun.EventTypeCompleted {
		t.Fatalf("unexpected terminal state: %#v", snapshots[0])
	}
}

func TestQueryReconcilesOlderRunsByIDWithinSession(t *testing.T) {
	repository := agentrunmemory.New()
	now := time.Date(2026, 12, 15, 10, 0, 0, 0, time.UTC)
	commands := agentrunservice.CommandService{Repository: repository, IDs: &sequenceIDs{}, Now: func() time.Time {
		now = now.Add(time.Second)
		return now
	}}
	oldRun, err := commands.Start(context.Background(), agentruncommand.Start{SessionID: "session", Title: "old"})
	if err != nil {
		t.Fatal(err)
	}
	_, err = commands.Finish(context.Background(), agentruncommand.Finish{RunID: oldRun.ID, Status: domainagentrun.StatusSucceeded})
	if err != nil {
		t.Fatal(err)
	}
	_, err = commands.Start(context.Background(), agentruncommand.Start{SessionID: "session", Title: "recent"})
	if err != nil {
		t.Fatal(err)
	}
	foreignRun, err := commands.Start(context.Background(), agentruncommand.Start{SessionID: "other-session", Title: "foreign"})
	if err != nil {
		t.Fatal(err)
	}

	snapshots, err := (agentrunservice.QueryService{Repository: repository}).ListSessionRuns(context.Background(), agentrunquery.ListSessionRuns{
		SessionID: "session", Limit: 1, RunIDs: []string{oldRun.ID, foreignRun.ID},
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(snapshots) != 2 || snapshots[0].Run.ID != oldRun.ID || snapshots[0].Run.Status != domainagentrun.StatusSucceeded {
		t.Fatalf("requested older run was not reconciled: %+v", snapshots)
	}
	for _, snapshot := range snapshots {
		if snapshot.Run.SessionID != "session" {
			t.Fatalf("cross-session run leaked: %+v", snapshot.Run)
		}
	}
}

func TestQuerySnapshotUsesLatestPlanProgressEvent(t *testing.T) {
	repository := agentrunmemory.New()
	commands := agentrunservice.CommandService{Repository: repository, IDs: &sequenceIDs{}}
	run, err := commands.Start(context.Background(), agentruncommand.Start{SessionID: "session", Kind: domainagentrun.KindPlan, TotalSteps: 3})
	if err != nil {
		t.Fatal(err)
	}
	if _, err = commands.Append(context.Background(), agentruncommand.Append{RunID: run.ID, Type: domainagentrun.EventTypePlanUpdate, CurrentStep: 2, TotalSteps: 3}); err != nil {
		t.Fatal(err)
	}
	snapshots, err := (agentrunservice.QueryService{Repository: repository}).ListSessionRuns(context.Background(), agentrunquery.ListSessionRuns{SessionID: "session"})
	if err != nil {
		t.Fatal(err)
	}
	if len(snapshots) != 1 || snapshots[0].Run.CurrentStep != 2 || snapshots[0].Run.TotalSteps != 3 {
		t.Fatalf("stale snapshot progress: %+v", snapshots)
	}
}

func TestCommandServiceBoundsPersistenceWait(t *testing.T) {
	repository := blockingRunRepository{Repository: agentrunmemory.New()}
	commands := agentrunservice.CommandService{
		Repository:         repository,
		IDs:                &sequenceIDs{},
		PersistenceTimeout: 20 * time.Millisecond,
	}
	startedAt := time.Now()
	_, err := commands.Append(context.Background(), agentruncommand.Append{RunID: "run-1"})
	if !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("expected persistence deadline, got %v", err)
	}
	if elapsed := time.Since(startedAt); elapsed > time.Second {
		t.Fatalf("persistence timeout took too long: %s", elapsed)
	}
}

func TestCommandServiceRecoveryOnlyFinalizesOwnedRuns(t *testing.T) {
	repository := agentrunmemory.New()
	first := agentrunservice.CommandService{Repository: repository, IDs: &sequenceIDs{}, OwnerID: "runtime-a"}
	second := agentrunservice.CommandService{Repository: repository, IDs: &sequenceIDs{}, OwnerID: "runtime-b"}
	firstRun, err := first.Start(context.Background(), agentruncommand.Start{RunID: "run-a", SessionID: "session-1"})
	if err != nil {
		t.Fatal(err)
	}
	secondRun, err := second.Start(context.Background(), agentruncommand.Start{RunID: "run-b", SessionID: "session-2"})
	if err != nil {
		t.Fatal(err)
	}
	if err := first.RecoverRunning(context.Background()); err != nil {
		t.Fatal(err)
	}
	gotFirst, err := repository.GetRun(context.Background(), firstRun.ID)
	if err != nil {
		t.Fatal(err)
	}
	gotSecond, err := repository.GetRun(context.Background(), secondRun.ID)
	if err != nil {
		t.Fatal(err)
	}
	if gotFirst.Status != domainagentrun.StatusFailed {
		t.Fatalf("owned run was not recovered: %+v", gotFirst)
	}
	if gotSecond.Status != domainagentrun.StatusRunning {
		t.Fatalf("another runtime's active run was finalized: %+v", gotSecond)
	}
}

func TestCommandServiceRecoversInterruptedRuns(t *testing.T) {
	repository := agentrunmemory.New()
	commands := agentrunservice.CommandService{Repository: repository, IDs: &sequenceIDs{}}
	run, err := commands.Start(context.Background(), agentruncommand.Start{
		SessionID: "session-1", Kind: domainagentrun.KindPlan, Title: "Execute plan", TotalSteps: 3,
	})
	if err != nil {
		t.Fatalf("start run: %v", err)
	}
	if err := commands.RecoverRunning(context.Background()); err != nil {
		t.Fatalf("recover runs: %v", err)
	}
	recovered, err := repository.GetRun(context.Background(), run.ID)
	if err != nil {
		t.Fatalf("get recovered run: %v", err)
	}
	if recovered.Status != domainagentrun.StatusFailed || recovered.FinishedAt == nil {
		t.Fatalf("unexpected recovered run: %#v", recovered)
	}
	if recovered.ErrorMessage != "Agent restarted before run completed" {
		t.Fatalf("unexpected recovery message: %q", recovered.ErrorMessage)
	}
	events, err := repository.ListEvents(context.Background(), []string{run.ID})
	if err != nil {
		t.Fatalf("list recovery events: %v", err)
	}
	if len(events) != 1 || events[0].Type != domainagentrun.EventTypeFailed {
		t.Fatalf("unexpected recovery events: %#v", events)
	}
}

type sequenceIDs struct{ next int }

func (ids *sequenceIDs) NewID() string {
	ids.next++
	return fmt.Sprintf("id-%d", ids.next)
}

type blockingRunRepository struct {
	agentrunport.Repository
}

func (blockingRunRepository) GetRun(ctx context.Context, _ string) (domainagentrun.Run, error) {
	<-ctx.Done()
	return domainagentrun.Run{}, ctx.Err()
}
