package service

import (
	"context"
	"errors"
	"fmt"
	"reflect"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"myai/core/adapter/chat/pendinginput"
	generationcommand "myai/core/application/chat/generation/command"
	generationresult "myai/core/application/chat/generation/result"
	domainagentrun "myai/core/domain/agentrun"
	domaingeneration "myai/core/domain/generation"
	domainsubagent "myai/core/domain/subagent"
	"myai/core/llm"
	modelport "myai/core/port/model"
	"myai/core/session"
)

type continuationTestControl struct {
	mu      sync.Mutex
	paused  bool
	deleted bool
}

func (c *continuationTestControl) ContinuationAllowed(context.Context, string) (bool, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	return !c.paused && !c.deleted, nil
}
func (c *continuationTestControl) SetContinuationPaused(_ context.Context, _ string, paused bool) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.paused = paused
	return nil
}

type continuationGenerator func(context.Context, generationcommand.GenerationTask) (generationresult.GenerationResponse, error)

func (g continuationGenerator) Generate(ctx context.Context, cmd generationcommand.GenerationTask) (generationresult.GenerationResponse, error) {
	return g(ctx, cmd)
}

func newContinuationChat(g continuationGenerator) (*ChatService, *pendinginput.Queue) {
	queue := pendinginput.NewQueue()
	current := &session.Session{ID: "parent", Model: "test"}
	return NewChatService(ChatDependencies{
		Models: autoPlanModelRegistry{}, TurnInputQueue: queue, GenerationTasks: g,
		MessageCommands: &recordingAutoPlanMessages{current: current},
	}), queue
}

func childCompletion(id string) domainsubagent.AgentMessage {
	return domainsubagent.AgentMessage{ID: id, SourceTaskID: "child", RecipientAgentID: "parent", Kind: domainsubagent.AgentMessageKindTaskResult,
		Content: "child result " + id, Trigger: domainsubagent.AgentMessageTriggerTurn, Status: domainsubagent.AgentMessagePending, CreatedAt: time.Now()}
}

func waitContinuationWorkers(t *testing.T, s *ChatService) {
	t.Helper()
	deadline := time.NewTimer(3 * time.Second)
	defer deadline.Stop()
	tick := time.NewTicker(time.Millisecond)
	defer tick.Stop()
	for {
		s.pendingWakeMu.Lock()
		n := len(s.pendingWakes)
		s.pendingWakeMu.Unlock()
		if n == 0 {
			return
		}
		select {
		case <-deadline.C:
			t.Fatal("continuation worker did not exit")
		case <-tick.C:
		}
	}
}

func TestPendingTurnWaitsForLockAndCoalescesCompletions(t *testing.T) {
	var calls atomic.Int32
	s, queue := newContinuationChat(func(_ context.Context, cmd generationcommand.GenerationTask) (generationresult.GenerationResponse, error) {
		calls.Add(1)
		return generationresult.GenerationResponse{SessionID: cmd.Session.ID}, nil
	})
	unlock, _ := s.lockSessionOperation(context.Background(), "parent")
	if err := s.EnqueueTurnInputAgentMessage("parent", childCompletion("one")); err != nil {
		t.Fatal(err)
	}
	if err := s.EnqueueTurnInputAgentMessage("parent", childCompletion("two")); err != nil {
		t.Fatal(err)
	}
	if calls.Load() != 0 {
		t.Fatal("generated while foreground owns lock")
	}
	unlock()
	waitContinuationWorkers(t, s)
	if calls.Load() != 1 || queue.HasPending("parent") {
		t.Fatalf("calls=%d pending=%v", calls.Load(), queue.HasPending("parent"))
	}
}

func TestForegroundConsumptionPreventsDuplicateBackgroundAnswer(t *testing.T) {
	var calls atomic.Int32
	s, queue := newContinuationChat(func(context.Context, generationcommand.GenerationTask) (generationresult.GenerationResponse, error) {
		calls.Add(1)
		return generationresult.GenerationResponse{}, nil
	})
	unlock, _ := s.lockSessionOperation(context.Background(), "parent")
	if err := s.EnqueueTurnInputAgentMessage("parent", childCompletion("one")); err != nil {
		t.Fatal(err)
	}
	for _, item := range queue.DrainIdentified("parent") {
		if err := queue.Acknowledge(item.ID); err != nil {
			t.Fatal(err)
		}
	}
	unlock()
	waitContinuationWorkers(t, s)
	if calls.Load() != 0 {
		t.Fatal("already consumed result produced another answer")
	}
}

func TestPauseCancelsBackgroundTurnAndRetainsResultAcrossRestart(t *testing.T) {
	started := make(chan struct{})
	control := &continuationTestControl{}
	s, queue := newContinuationChat(func(ctx context.Context, cmd generationcommand.GenerationTask) (generationresult.GenerationResponse, error) {
		cmd.Stream.OnRunStarted(domainagentrun.Run{ID: "run-1", SessionID: "parent"})
		close(started)
		<-ctx.Done()
		return generationresult.GenerationResponse{}, ctx.Err()
	})
	s.dependencies.ContinuationControl = control
	events, unsubscribe := s.SubscribeBackgroundTurns(16)
	defer unsubscribe()
	if err := s.EnqueueTurnInputAgentMessage("parent", childCompletion("one")); err != nil {
		t.Fatal(err)
	}
	select {
	case <-started:
	case <-time.After(3 * time.Second):
		t.Fatal("not started")
	}
	if err := s.PauseSessionContinuations(context.Background(), "parent"); err != nil {
		t.Fatal(err)
	}
	waitContinuationWorkers(t, s)
	if !queue.HasPending("parent") {
		t.Fatal("canceled turn lost result")
	}
	var terminal BackgroundTurnEvent
	for len(events) > 0 {
		terminal = <-events
	}
	if terminal.Kind != "completed" || terminal.Status != "paused" {
		t.Fatalf("terminal=%#v", terminal)
	}
	// A fresh service instance must honor the durable pause, not just its map.
	restarted := NewChatService(ChatDependencies{ContinuationControl: control})
	if _, _, err := restarted.beginContinuation(context.Background(), "parent"); !errors.Is(err, ErrContinuationPaused) {
		t.Fatalf("restart ignored pause: %v", err)
	}
	if err := restarted.resumeContinuations(context.Background(), "parent"); err != nil {
		t.Fatal(err)
	}
	_, finish, err := restarted.beginContinuation(context.Background(), "parent")
	if err != nil {
		t.Fatal(err)
	}
	finish()
}

func TestLateCompletionsDoNotRestartPausedOrDeletedSession(t *testing.T) {
	for _, deleted := range []bool{false, true} {
		var calls atomic.Int32
		s, queue := newContinuationChat(func(context.Context, generationcommand.GenerationTask) (generationresult.GenerationResponse, error) {
			calls.Add(1)
			return generationresult.GenerationResponse{}, nil
		})
		s.dependencies.ContinuationControl = &continuationTestControl{paused: !deleted, deleted: deleted}
		if err := s.EnqueueTurnInputAgentMessage("parent", childCompletion("late")); err != nil {
			t.Fatal(err)
		}
		waitContinuationWorkers(t, s)
		if calls.Load() != 0 || !queue.HasPending("parent") {
			t.Fatal("late completion ran or disappeared")
		}
	}
}

func TestCompletionDuringBackgroundGenerationSchedulesFollowingTurn(t *testing.T) {
	var calls atomic.Int32
	var s *ChatService
	s, _ = newContinuationChat(func(_ context.Context, cmd generationcommand.GenerationTask) (generationresult.GenerationResponse, error) {
		if calls.Add(1) == 1 {
			if err := s.EnqueueTurnInputAgentMessage("parent", childCompletion("later")); err != nil {
				return generationresult.GenerationResponse{}, err
			}
		}
		return generationresult.GenerationResponse{SessionID: cmd.Session.ID}, nil
	})
	if err := s.EnqueueTurnInputAgentMessage("parent", childCompletion("first")); err != nil {
		t.Fatal(err)
	}
	waitContinuationWorkers(t, s)
	if calls.Load() != 2 {
		t.Fatalf("late wake lost, calls=%d", calls.Load())
	}
}

func TestQueuedUserInputStartsItsOwnBackgroundTurn(t *testing.T) {
	var latest generationcommand.GenerationTask
	messages := &recordingAutoPlanMessages{current: &session.Session{ID: "parent", Model: "test"}}
	s := NewChatService(ChatDependencies{
		Models: autoPlanModelRegistry{}, TurnInputQueue: pendinginput.NewQueue(), GenerationTasks: continuationGenerator(func(_ context.Context, command generationcommand.GenerationTask) (generationresult.GenerationResponse, error) {
			latest = command
			command.Stream.OnAnswer("queued answer")
			return generationresult.GenerationResponse{
				SessionID: command.Session.ID,
				Result:    modelport.ChatResult{Content: "queued answer"},
			}, nil
		}),
		MessageCommands: messages,
	})
	events, unsubscribe := s.SubscribeBackgroundTurns(8)
	defer unsubscribe()
	unlock, err := s.lockSessionOperation(context.Background(), "parent")
	if err != nil {
		t.Fatal(err)
	}
	if err := s.EnqueueQueuedUserTurn(context.Background(), "parent", "request-queued", "please cancel the timer"); err != nil {
		t.Fatal(err)
	}
	select {
	case event := <-events:
		t.Fatalf("queued input ran before the current operation released its lock: %#v", event)
	case <-time.After(20 * time.Millisecond):
	}
	unlock()
	waitContinuationWorkers(t, s)
	if latest.LatestInput != "please cancel the timer" || latest.Stream.CorrelationID == "" || latest.Stream.CorrelationID == "request-queued" {
		t.Fatalf("queued input lost its request identity: %#v", latest)
	}
	if len(messages.commands) != 1 || messages.commands[0].SourceID != "request-queued" || messages.commands[0].SourceKind != domaingeneration.PendingTurnSourceUserMessage {
		t.Fatalf("queued user message was not appended idempotently: %#v", messages.commands)
	}
	var observedDelta, observedCompletion bool
	for len(events) > 0 {
		event := <-events
		if event.RequestID != "request-queued" || event.TurnID == "request-queued" {
			t.Fatalf("background response was not correlated to the queued request: %#v", event)
		}
		observedDelta = observedDelta || (event.Kind == "delta" && event.Content == "queued answer")
		observedCompletion = observedCompletion || (event.Kind == "completed" && event.Content == "queued answer")
	}
	if !observedDelta || !observedCompletion {
		t.Fatalf("queued answer was not streamed to completion: delta=%v completed=%v", observedDelta, observedCompletion)
	}
}

type imageAckTestQueue struct {
	*pendinginput.Queue
	attempts []string
	ackError error
}

func (queue *imageAckTestQueue) Acknowledge(id string) error {
	queue.attempts = append(queue.attempts, id)
	if queue.ackError != nil && id == "img-request" {
		return queue.ackError
	}
	return queue.Queue.Acknowledge(id)
}

func TestQueuedUserImageRejectionCompletesOnlyTheRejectedItem(t *testing.T) {
	ackError := errors.New("ack unavailable")
	transient := errors.New("model unavailable")
	for _, tc := range []struct {
		name       string
		background bool
		failure    error
		ackError   error
		wantErr    error
		wantAck    []string
		wantCalls  []string
		wantQueued []string
	}{
		{name: "background rejection", background: true, failure: modelport.ErrImageInputRejected,
			wantAck: []string{"img-request", "next-request", "mailbox"}, wantCalls: []string{"one image", "plain next", "child result mailbox"}},
		{name: "background with failed ack", background: true, failure: modelport.ErrImageInputRejected, ackError: ackError, wantErr: ackError,
			wantAck: []string{"img-request"}, wantCalls: []string{"one image"}, wantQueued: []string{"img-request", "next-request", "mailbox"}},
		{name: "foreground rejection", failure: modelport.ErrImageInputRejected, wantErr: modelport.ErrImageInputRejected,
			wantCalls: []string{"one image"}, wantQueued: []string{"img-request", "next-request", "mailbox"}},
		{name: "background transient failure", background: true, failure: transient, wantErr: transient,
			wantCalls: []string{"one image"}, wantQueued: []string{"img-request", "next-request", "mailbox"}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var calls []string
			queue := &imageAckTestQueue{Queue: pendinginput.NewQueue(), ackError: tc.ackError}
			service := NewChatService(ChatDependencies{
				Models: autoPlanModelRegistry{}, TurnInputQueue: queue,
				MessageCommands: &recordingAutoPlanMessages{current: &session.Session{ID: "parent", Model: "test"}},
				GenerationTasks: continuationGenerator(func(_ context.Context, cmd generationcommand.GenerationTask) (generationresult.GenerationResponse, error) {
					calls = append(calls, cmd.LatestInput)
					if cmd.LatestInput == "one image" {
						return generationresult.GenerationResponse{}, fmt.Errorf("generation failed: %w", tc.failure)
					}
					return generationresult.GenerationResponse{Result: modelport.ChatResult{Content: "answered"}}, nil
				}),
			})
			events, unsubscribe := service.SubscribeBackgroundTurns(8)
			defer unsubscribe()
			if err := queue.EnqueueNextTurn("parent", "img-request", "one image"); err != nil {
				t.Fatal(err)
			}
			if err := queue.EnqueueNextTurn("parent", "next-request", "plain next"); err != nil {
				t.Fatal(err)
			}
			if err := queue.EnqueueAgentMessage("parent", childCompletion("mailbox")); err != nil {
				t.Fatal(err)
			}
			if _, err := service.continuePendingStreamForSession(t.Context(), "parent", llm.ChatStreamHandler{}, tc.background); !errors.Is(err, tc.wantErr) {
				t.Fatalf("generation error = %v, want %v", err, tc.wantErr)
			}
			var queued []string
			for _, item := range queue.DrainIdentified("parent") {
				queued = append(queued, item.ID)
			}
			if !reflect.DeepEqual(calls, tc.wantCalls) || !reflect.DeepEqual(queue.attempts, tc.wantAck) || !reflect.DeepEqual(queued, tc.wantQueued) {
				t.Fatalf("calls=%v ack=%v queued=%v", calls, queue.attempts, queued)
			}
			if tc.background {
				select {
				case event := <-events:
					if event.RequestID != "img-request" || event.Kind != "completed" || event.Status != "failed" || !strings.Contains(event.Error, tc.failure.Error()) {
						t.Fatalf("wrong queued failure event: %+v", event)
					}
				default:
					t.Fatal("queued failure did not emit a completion event")
				}
			} else if len(events) != 0 {
				t.Fatal("foreground failure emitted a background event")
			}
		})
	}
}

func TestBackgroundStreamIdentitySequenceAndSlowSubscriber(t *testing.T) {
	s := NewChatService(ChatDependencies{})
	fast, unsubscribe := s.SubscribeBackgroundTurns(16)
	defer unsubscribe()
	slow, stopSlow := s.SubscribeBackgroundTurns(1)
	defer stopSlow()
	stream, finish := s.backgroundStream("parent")
	stream.OnRunStarted(domainagentrun.Run{ID: "run", SessionID: "parent"})
	stream.OnAnswer("hello")
	stream.OnRunCompleted(domainagentrun.Run{ID: "run", Status: domainagentrun.StatusSucceeded})
	finish(ChatResponse{MessageID: "assistant-history-row", Result: llm.ChatResult{Content: "hello"}}, nil)
	var previous uint64
	for i := 0; i < 4; i++ {
		e := <-fast
		if e.Sequence <= previous || e.SessionID != "parent" || e.TurnID != stream.CorrelationID {
			t.Fatalf("invalid event: %#v", e)
		}
		wantID := ""
		if i == 3 {
			wantID = "assistant-history-row"
		}
		if e.MessageID != wantID {
			t.Fatalf("message ID must belong to completion only: %#v", e)
		}
		if i == 2 && (e.Kind != "run_completed" || e.RunID != "run") {
			t.Fatalf("run completion event missing identity: %#v", e)
		}
		if i == 3 && (e.Kind != "completed" || e.RunID != "") {
			t.Fatalf("turn completion event must be separate: %#v", e)
		}
		previous = e.Sequence
	}
	<-slow
	if _, open := <-slow; open {
		t.Fatal("slow subscriber should require resync")
	}
	second, _ := s.backgroundStream("parent")
	if second.CorrelationID == stream.CorrelationID {
		t.Fatal("continuation reused turn identity")
	}
}
