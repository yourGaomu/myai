package chat

import (
	"context"
	journal "myai/core/adapter/persistence/outbox/journal"
	runtime "myai/core/application/runtime/service"
	modelport "myai/core/port/model"
	"strings"
	"testing"
	"time"
)

type auditCurrentSession struct{ id string }

func (a auditCurrentSession) SetCurrentSession(context.Context, string, string, time.Duration) error {
	return nil
}
func (a auditCurrentSession) DeleteCurrentSession(context.Context, string) error { return nil }
func (a auditCurrentSession) GetCurrentSession(context.Context, string) (string, error) {
	return a.id, nil
}

type reviewModel struct{ oldAnswer, newInput bool }

func (m *reviewModel) Generate(_ context.Context, req modelport.GenerateRequest) (modelport.ChatResult, error) {
	if len(req.Messages) > 0 && strings.HasPrefix(req.Messages[0].Text(), "You are the intent classifier") {
		return modelport.ChatResult{Content: `{"intent":"conversation","confidence":1,"reason":"review"}`}, nil
	}
	for _, msg := range req.Messages {
		m.oldAnswer = m.oldAnswer || strings.Contains(msg.Text(), "outbox-recovery-answer")
		m.newInput = m.newInput || strings.Contains(msg.Text(), "next-sample-42")
	}
	return modelport.ChatResult{Content: "done"}, nil
}

// The repository and models are local test doubles. The journal is a real temporary SQLite file.
func TestReviewReplayAfterBootstrap(t *testing.T) {
	t.Run("load-first", func(t *testing.T) { reviewReplay(t, false) })
	t.Run("replay-first-control", func(t *testing.T) { reviewReplay(t, true) })
}
func reviewReplay(t *testing.T, replayFirst bool) {
	ctx := planRecoveryContext(t)
	original := newOutboxRecoveryHarness(t, journal.Options{})
	original.sendToolTurn(t, ctx)
	accepted := outboxRecoveryMessages(outboxRecoveryPending(t, ctx, original.journal))
	if err := original.journal.Close(); err != nil {
		t.Fatal(err)
	}
	fresh := &outboxRecoveryHarness{store: original.store, model: original.model, effect: original.effect, tools: original.tools, path: original.path, options: original.options, sessionID: original.sessionID, async: &planRecoveryDelayedExecutor{}}
	fresh.open(t, runtime.AsyncTaskService{Executor: fresh.async})
	spy := &reviewModel{}
	fresh.chat = NewService(Configuration{Sessions: fresh.memory, Store: fresh.store, Async: fresh.async, PersistenceQueue: fresh.queue, DefaultModel: planRecoveryModelID, Models: &planRecoveryRegistry{model: spy}, Tools: fresh.tools, HistoryStoreFactory: planRecoveryNoHistory{t: t}, Cache: auditCurrentSession{fresh.sessionID}})
	if replayFirst {
		fresh.async.drain()
		if err := fresh.chat.Bootstrap(ctx); err != nil {
			t.Fatal(err)
		}
	} else {
		bootstrapped := make(chan error, 1)
		go func() { bootstrapped <- fresh.chat.Bootstrap(ctx) }()
		if fresh.async.pending() == 0 {
			t.Fatal("expected pending replay")
		}
		fresh.async.drain()
		if err := <-bootstrapped; err != nil {
			t.Fatal(err)
		}
	}
	if fresh.chat.CurrentSessionID() != fresh.sessionID {
		t.Fatal("current session not restored")
	}
	before, err := fresh.memory.Snapshot(fresh.sessionID)
	if err != nil {
		t.Fatal(err)
	}
	fresh.async.drain()
	if err := fresh.chat.FlushPersistence(ctx); err != nil {
		t.Fatal(err)
	}
	if err := fresh.chat.LoadSession(ctx, fresh.sessionID); err != nil {
		t.Fatal(err)
	}
	after, err := fresh.memory.Snapshot(fresh.sessionID)
	if err != nil {
		t.Fatal(err)
	}
	visible, err := fresh.chat.ListSessionMessages(ctx, fresh.sessionID)
	if err != nil {
		t.Fatal(err)
	}
	persisted := len(fresh.store.messageRecords(fresh.sessionID))
	t.Logf("accepted=%d memoryBefore=%d persisted=%d memoryAfterReload=%d historicalQuery=%d", len(accepted), len(before.Messages), persisted, len(after.Messages), len(visible))
	if persisted != len(accepted) || len(visible) != len(accepted) || len(before.Messages) != persisted+1 || len(after.Messages) != persisted+1 {
		t.Fatal("unexpected snapshot after replay")
	}
	_, err = fresh.chat.SendMessageStreamForSession(ctx, fresh.sessionID, "next-sample-42", modelport.ChatStreamHandler{})
	if err != nil {
		t.Fatal(err)
	}
	fresh.async.drain()
	t.Logf("next model input: sawNewInput=%v sawPreviousAnswer=%v", spy.newInput, spy.oldAnswer)
	if !spy.newInput || !spy.oldAnswer {
		t.Fatal("model did not receive both turns")
	}
}
