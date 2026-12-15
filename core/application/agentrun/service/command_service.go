package service

import (
	"context"
	"errors"
	"strings"
	"time"

	agentrunapi "myai/core/application/agentrun/api"
	agentruncommand "myai/core/application/agentrun/command"
	domainagentrun "myai/core/domain/agentrun"
	agentrunport "myai/core/port/agentrun"
)

type CommandService struct {
	Repository         agentrunport.Repository
	IDs                agentrunport.IDGenerator
	OwnerID            string
	Now                func() time.Time
	PersistenceTimeout time.Duration
}

var _ agentrunapi.CommandService = CommandService{}

const defaultPersistenceTimeout = 5 * time.Second

func (s CommandService) Start(ctx context.Context, command agentruncommand.Start) (domainagentrun.Run, error) {
	if s.Repository == nil {
		return domainagentrun.Run{}, errors.New("agent run repository is nil")
	}
	if s.IDs == nil {
		return domainagentrun.Run{}, errors.New("agent run id generator is nil")
	}
	runID := strings.TrimSpace(command.RunID)
	if runID == "" {
		runID = s.IDs.NewID()
	}
	requestID := strings.TrimSpace(command.RequestID)
	if requestID == "" {
		requestID = runID
	}
	run := domainagentrun.Run{
		ID: runID, OwnerID: strings.TrimSpace(s.OwnerID), RequestID: requestID, SessionID: strings.TrimSpace(command.SessionID),
		ParentRunID: strings.TrimSpace(command.ParentRunID), PlanID: strings.TrimSpace(command.PlanID),
		StepID: strings.TrimSpace(command.StepID), TaskID: strings.TrimSpace(command.TaskID),
		Kind: command.Kind, Title: strings.TrimSpace(command.Title), Reason: strings.TrimSpace(command.Reason),
		Status: domainagentrun.StatusRunning, TotalSteps: command.TotalSteps, StartedAt: s.now(),
	}
	if run.Kind == "" {
		run.Kind = domainagentrun.KindChat
	}
	if err := run.Validate(); err != nil {
		return domainagentrun.Run{}, err
	}
	persistenceCtx, cancel := s.persistenceContext(ctx)
	defer cancel()
	if err := s.Repository.SaveRun(persistenceCtx, run); err != nil {
		return domainagentrun.Run{}, err
	}
	return run, nil
}

func (s CommandService) Append(ctx context.Context, command agentruncommand.Append) (domainagentrun.Event, error) {
	if s.Repository == nil {
		return domainagentrun.Event{}, errors.New("agent run repository is nil")
	}
	if s.IDs == nil {
		return domainagentrun.Event{}, errors.New("agent run id generator is nil")
	}
	persistenceCtx, cancel := s.persistenceContext(ctx)
	defer cancel()
	return s.append(persistenceCtx, command)
}

func (s CommandService) append(ctx context.Context, command agentruncommand.Append) (domainagentrun.Event, error) {
	run, err := s.Repository.GetRun(ctx, strings.TrimSpace(command.RunID))
	if err != nil {
		return domainagentrun.Event{}, err
	}
	sequence, err := s.Repository.NextEventSequence(ctx, run.ID)
	if err != nil {
		return domainagentrun.Event{}, err
	}
	event := domainagentrun.Event{
		ID: s.IDs.NewID(), RunID: run.ID, SessionID: run.SessionID, Sequence: sequence,
		Type: command.Type, Title: strings.TrimSpace(command.Title), Content: command.Content, MessageID: command.MessageID,
		ToolName: command.ToolName, Arguments: command.Arguments, Status: command.Status,
		ToolCallID: command.ToolCallID,
		ErrorCode:  command.ErrorCode, ErrorMessage: command.ErrorMessage, Truncated: command.Truncated,
		CurrentStep: command.CurrentStep, TotalSteps: command.TotalSteps, CreatedAt: s.now(),
	}
	if err := event.Validate(); err != nil {
		return domainagentrun.Event{}, err
	}
	if err := s.Repository.SaveEvent(ctx, event); err != nil {
		return domainagentrun.Event{}, err
	}
	return event, nil
}

func (s CommandService) ReplaceEventContent(ctx context.Context, command agentruncommand.ReplaceEventContent) error {
	if s.Repository == nil {
		return errors.New("agent run repository is nil")
	}
	if strings.TrimSpace(command.RunID) == "" || strings.TrimSpace(command.EventID) == "" {
		return errors.New("agent run event identity is empty")
	}
	persistenceCtx, cancel := s.persistenceContext(ctx)
	defer cancel()
	return s.Repository.ReplaceEventContent(persistenceCtx, command.RunID, command.EventID, command.Content, command.Truncated)
}

func (s CommandService) Finish(ctx context.Context, command agentruncommand.Finish) (domainagentrun.Run, error) {
	run, _, err := s.FinishOnce(ctx, command)
	return run, err
}

// FinishOnce atomically commits a terminal run and its terminal event.
func (s CommandService) FinishOnce(ctx context.Context, command agentruncommand.Finish) (domainagentrun.Run, bool, error) {
	if s.Repository == nil {
		return domainagentrun.Run{}, false, errors.New("agent run repository is nil")
	}
	if s.IDs == nil {
		return domainagentrun.Run{}, false, errors.New("agent run id generator is nil")
	}
	persistenceCtx, cancel := s.persistenceContext(ctx)
	defer cancel()
	for attempt := 0; attempt < 8; attempt++ {
		run, err := s.Repository.GetRun(persistenceCtx, strings.TrimSpace(command.RunID))
		if err != nil {
			return domainagentrun.Run{}, false, err
		}
		if run.IsTerminal() {
			return run, false, nil
		}
		status := command.Status
		if status == "" {
			status = domainagentrun.StatusSucceeded
		}
		if status != domainagentrun.StatusSucceeded && status != domainagentrun.StatusFailed && status != domainagentrun.StatusPaused && status != domainagentrun.StatusCanceled {
			return domainagentrun.Run{}, false, errors.New("invalid agent run terminal status")
		}
		now := s.now()
		run.Status = status
		run.ErrorMessage = strings.TrimSpace(command.ErrorMessage)
		run.CurrentStep = command.CurrentStep
		if command.TotalSteps > 0 {
			run.TotalSteps = command.TotalSteps
		}
		run.FinishedAt = &now
		run.LastSequence++
		if err := run.Validate(); err != nil {
			return domainagentrun.Run{}, false, err
		}
		eventType, title := terminalEvent(status)
		event := domainagentrun.Event{ID: s.IDs.NewID(), RunID: run.ID, SessionID: run.SessionID, Sequence: run.LastSequence, Type: eventType, Title: title, Content: run.ErrorMessage, Status: string(status), CurrentStep: run.CurrentStep, TotalSteps: run.TotalSteps, CreatedAt: now}
		if err := event.Validate(); err != nil {
			return domainagentrun.Run{}, false, err
		}
		finished, committed, err := s.Repository.FinalizeRun(persistenceCtx, run, event)
		if err != nil {
			return domainagentrun.Run{}, false, err
		}
		if committed {
			return finished, true, nil
		}
		if finished.IsTerminal() {
			return finished, false, nil
		}
	}
	return domainagentrun.Run{}, false, errors.New("agent run changed too often to finalize")
}

// RecoverRunning closes runs left behind by an agent process that exited before
// it could publish a terminal state.
func (s CommandService) RecoverRunning(ctx context.Context) error {
	if s.Repository == nil {
		return errors.New("agent run repository is nil")
	}
	persistenceCtx, cancel := s.persistenceContext(ctx)
	defer cancel()
	runs, err := s.Repository.ListRunning(persistenceCtx, strings.TrimSpace(s.OwnerID))
	if err != nil {
		return err
	}
	var recoveryErrors []error
	for _, run := range runs {
		if _, err := s.Finish(context.Background(), agentruncommand.Finish{
			RunID: run.ID, Status: domainagentrun.StatusFailed,
			ErrorMessage: "Agent restarted before run completed",
			CurrentStep:  run.CurrentStep, TotalSteps: run.TotalSteps,
		}); err != nil {
			recoveryErrors = append(recoveryErrors, err)
		}
	}
	return errors.Join(recoveryErrors...)
}

func terminalEvent(status domainagentrun.Status) (domainagentrun.EventType, string) {
	switch status {
	case domainagentrun.StatusPaused:
		return domainagentrun.EventTypePaused, "Run paused"
	case domainagentrun.StatusCanceled:
		return domainagentrun.EventTypeCanceled, "Run canceled"
	case domainagentrun.StatusFailed:
		return domainagentrun.EventTypeFailed, "Run failed"
	default:
		return domainagentrun.EventTypeCompleted, "Run completed"
	}
}

func (s CommandService) now() time.Time {
	if s.Now != nil {
		return s.Now().UTC()
	}
	return time.Now().UTC()
}

func (s CommandService) persistenceContext(parent context.Context) (context.Context, context.CancelFunc) {
	if parent == nil {
		parent = context.Background()
	}
	timeout := s.PersistenceTimeout
	if timeout <= 0 {
		timeout = defaultPersistenceTimeout
	}
	return context.WithTimeout(context.WithoutCancel(parent), timeout)
}
