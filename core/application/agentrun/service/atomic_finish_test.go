package service_test

import (
	"context"
	"errors"
	"fmt"
	"sync"
	"testing"

	memory "myai/core/adapter/persistence/memory/agentrun"
	command "myai/core/application/agentrun/command"
	service "myai/core/application/agentrun/service"
	domain "myai/core/domain/agentrun"
	port "myai/core/port/agentrun"
)

type atomicFinishIDs struct {
	mu sync.Mutex
	n  int
}

func (ids *atomicFinishIDs) NewID() string {
	ids.mu.Lock()
	defer ids.mu.Unlock()
	ids.n++
	return fmt.Sprintf("atomic-%d", ids.n)
}

type atomicFinishObserver struct {
	mu    sync.Mutex
	count int
}

func (o *atomicFinishObserver) AgentRunCompleted(context.Context, domain.Run) {
	o.mu.Lock()
	o.count++
	o.mu.Unlock()
}

type failedFinalization struct {
	port.Repository
	err error
}

func (r failedFinalization) FinalizeRun(context.Context, domain.Run, domain.Event) (domain.Run, bool, error) {
	return domain.Run{}, false, r.err
}

func TestConcurrentFinishCommitsOneTerminalEventAndOneObservation(t *testing.T) {
	ctx := context.Background()
	repository := memory.New()
	ids := &atomicFinishIDs{}
	base := service.CommandService{Repository: repository, IDs: ids}
	run, err := base.Start(ctx, command.Start{SessionID: "session"})
	if err != nil {
		t.Fatal(err)
	}
	observer := &atomicFinishObserver{}
	commands := service.ObservingCommandService{Inner: base, Observer: observer}
	type result struct {
		committed bool
		run       domain.Run
		err       error
	}
	results := make(chan result, 2)
	start := make(chan struct{})
	var wg sync.WaitGroup
	for _, status := range []domain.Status{domain.StatusSucceeded, domain.StatusFailed} {
		wg.Add(1)
		go func(status domain.Status) {
			defer wg.Done()
			<-start
			finished, committed, err := commands.FinishOnce(ctx, command.Finish{RunID: run.ID, Status: status})
			results <- result{committed, finished, err}
		}(status)
	}
	close(start)
	wg.Wait()
	close(results)
	committed := 0
	for result := range results {
		if result.err != nil {
			t.Fatal(result.err)
		}
		if result.committed {
			committed++
		}
	}
	if committed != 1 {
		t.Fatalf("committed terminal transitions=%d, want 1", committed)
	}
	finished, err := repository.GetRun(ctx, run.ID)
	if err != nil {
		t.Fatal(err)
	}
	events, err := repository.ListEvents(ctx, []string{run.ID})
	if err != nil {
		t.Fatal(err)
	}
	if len(events) != 1 || events[0].Sequence != finished.LastSequence || string(finished.Status) != string(events[0].Status) {
		t.Fatalf("run/event disagree: run=%+v events=%+v", finished, events)
	}
	observer.mu.Lock()
	observed := observer.count
	observer.mu.Unlock()
	if observed != 1 {
		t.Fatalf("completion notifications=%d, want 1", observed)
	}
}

func TestFailedAtomicFinalizationLeavesRunRunningWithoutTerminalEvent(t *testing.T) {
	ctx := context.Background()
	base := memory.New()
	repository := failedFinalization{Repository: base, err: errors.New("injected finalization failure")}
	commands := service.CommandService{Repository: repository, IDs: &atomicFinishIDs{}}
	run, err := commands.Start(ctx, command.Start{SessionID: "session"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err = commands.Finish(ctx, command.Finish{RunID: run.ID, Status: domain.StatusSucceeded}); err == nil {
		t.Fatal("expected injected failure")
	}
	stored, err := base.GetRun(ctx, run.ID)
	if err != nil {
		t.Fatal(err)
	}
	events, err := base.ListEvents(ctx, []string{run.ID})
	if err != nil {
		t.Fatal(err)
	}
	if stored.Status != domain.StatusRunning || len(events) != 0 {
		t.Fatalf("partial terminal write: run=%s events=%+v", stored.Status, events)
	}
}
