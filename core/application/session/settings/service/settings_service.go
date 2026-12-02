package service

import (
	"context"
	"errors"
	"fmt"
	"strings"

	settingscommand "myai/core/application/session/settings/command"
	settingsport "myai/core/application/session/settings/port"
	"myai/core/contextmgr"
	generation "myai/core/domain/generation"
	routegroup "myai/core/domain/modelroute"
	modelport "myai/core/port/model"
	routegroupport "myai/core/port/modelroute"
	"myai/core/session"
)

type SettingsService struct {
	// 设置操作先确保目标会话加载到内存，再修改聚合根；持久化和事件由 UseCase 负责。
	Memory      settingsport.MemoryStore
	Loader      settingsport.SessionLoader
	Models      modelport.Registry
	RouteGroups routegroupport.Repository
}

var _ settingsport.SettingsService = SettingsService{}

func (s SettingsService) SwitchModel(ctx context.Context, command settingscommand.SwitchModel) (*session.Session, error) {
	modelID := strings.TrimSpace(command.ModelID)
	if modelID == "" {
		return nil, errors.New("model id is empty")
	}
	if s.Memory == nil {
		return nil, errors.New("session manager is nil")
	}
	if s.Models == nil {
		return nil, errors.New("llm client is nil")
	}
	if groupID, isGroup := routegroup.ParseSelectionID(modelID); isGroup {
		if s.RouteGroups == nil {
			return nil, fmt.Errorf("route group not found: %s", groupID)
		}
		group, err := s.RouteGroups.GetGroup(ctx, groupID)
		if err != nil {
			return nil, fmt.Errorf("route group not found: %s", groupID)
		}
		if !group.Enabled {
			return nil, fmt.Errorf("route group is disabled: %s", groupID)
		}
	} else if !s.Models.HasModel(modelID) {
		return nil, fmt.Errorf("model not found: %s", modelID)
	}

	sessionID := strings.TrimSpace(command.SessionID)
	if sessionID == "" {
		return nil, s.Memory.SwitchModel(modelID)
	}

	current, err := s.ensureInMemory(ctx, sessionID)
	if err != nil {
		return nil, err
	}
	if err := s.Memory.SwitchModelForSession(current.ID, modelID); err != nil {
		return nil, err
	}
	return s.Memory.GetSession(current.ID)
}

func (s SettingsService) SetPermissionMode(ctx context.Context, command settingscommand.SetPermissionMode) (*session.Session, error) {
	if s.Memory == nil {
		return nil, errors.New("session manager is nil")
	}

	permissionMode := session.PermissionMode(strings.TrimSpace(command.Mode))
	if !session.IsPermissionMode(permissionMode) {
		return nil, fmt.Errorf("unsupported permission mode: %s", command.Mode)
	}

	current, err := s.ensureInMemory(ctx, command.SessionID)
	if err != nil {
		return nil, err
	}
	if err := s.Memory.SetPermissionModeForSession(current.ID, permissionMode); err != nil {
		return nil, err
	}
	return s.Memory.GetSession(current.ID)
}

func (s SettingsService) SetAgentMode(ctx context.Context, command settingscommand.SetAgentMode) (*session.Session, error) {
	if s.Memory == nil {
		return nil, errors.New("session manager is nil")
	}

	agentMode := session.AgentMode(strings.TrimSpace(command.Mode))
	if !session.IsAgentMode(agentMode) {
		return nil, fmt.Errorf("unsupported agent mode: %s", command.Mode)
	}

	current, err := s.ensureInMemory(ctx, command.SessionID)
	if err != nil {
		return nil, err
	}
	if err := s.Memory.SetAgentModeForSession(current.ID, agentMode); err != nil {
		return nil, err
	}
	return s.Memory.GetSession(current.ID)
}

func (s SettingsService) SetContextWindow(ctx context.Context, command settingscommand.SetContextWindow) (*session.Session, error) {
	if s.Memory == nil {
		return nil, errors.New("session manager is nil")
	}
	if command.WindowK != 0 {
		if err := contextmgr.ValidateWindowK(command.WindowK); err != nil {
			return nil, err
		}
	}

	current, err := s.ensureInMemory(ctx, command.SessionID)
	if err != nil {
		return nil, err
	}
	if err := s.Memory.SetContextWindowKForSession(current.ID, command.WindowK); err != nil {
		return nil, err
	}
	return s.Memory.GetSession(current.ID)
}

func (s SettingsService) SetGenerationSettings(ctx context.Context, command settingscommand.SetGenerationSettings) (*session.Session, error) {
	if s.Memory == nil {
		return nil, errors.New("session manager is nil")
	}
	if err := generation.Validate(command.Settings); err != nil {
		return nil, fmt.Errorf("invalid session generation settings: %w", err)
	}

	current, err := s.ensureInMemory(ctx, command.SessionID)
	if err != nil {
		return nil, err
	}
	settings := generation.Clone(command.Settings)
	if err := s.Memory.SetGenerationSettingsForSession(current.ID, settings); err != nil {
		return nil, err
	}
	return s.Memory.GetSession(current.ID)
}

func (s SettingsService) SetStyleInstruction(ctx context.Context, command settingscommand.SetStyleInstruction) (*session.Session, error) {
	if s.Memory == nil {
		return nil, errors.New("session manager is nil")
	}
	instruction, err := session.NormalizeStyleInstruction(command.Instruction)
	if err != nil {
		return nil, err
	}

	current, err := s.ensureInMemory(ctx, command.SessionID)
	if err != nil {
		return nil, err
	}
	if err := s.Memory.SetStyleInstructionForSession(current.ID, instruction); err != nil {
		return nil, err
	}
	return s.Memory.GetSession(current.ID)
}

func (s SettingsService) SetRAGSettings(ctx context.Context, command settingscommand.SetRAGSettings) (*session.Session, error) {
	if s.Memory == nil {
		return nil, errors.New("session manager is nil")
	}
	settings := session.NormalizeRAGSettings(command.Settings)
	if err := session.ValidateRAGSettings(settings); err != nil {
		return nil, err
	}

	current, err := s.ensureInMemory(ctx, command.SessionID)
	if err != nil {
		return nil, err
	}
	if err := s.Memory.SetRAGSettingsForSession(current.ID, settings); err != nil {
		return nil, err
	}
	return s.Memory.GetSession(current.ID)
}

func (s SettingsService) SetToolAllowlist(ctx context.Context, sessionID string, allowed []string, enforce bool) (*session.Session, error) {
	current, err := s.ensureInMemory(ctx, sessionID)
	if err != nil {
		return nil, err
	}
	memory, ok := s.Memory.(interface {
		SetToolAllowlistForSession(string, []string, bool) error
	})
	if !ok {
		return nil, errors.New("session memory does not support tool allowlists")
	}
	if err := memory.SetToolAllowlistForSession(current.ID, allowed, enforce); err != nil {
		return nil, err
	}
	return s.Memory.GetSession(current.ID)
}

func (s SettingsService) ensureInMemory(ctx context.Context, sessionID string) (*session.Session, error) {
	sessionID = strings.TrimSpace(sessionID)
	if sessionID == "" {
		return nil, errors.New("session id is empty")
	}
	if s.Loader != nil {
		return s.Loader.Load(ctx, sessionID)
	}
	return s.Memory.GetSession(sessionID)
}
