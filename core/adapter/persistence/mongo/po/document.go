package po

import (
	tooldef "myai/core/tool/tool"
	"time"
)

type SessionDocument struct {
	ID                   string                        `bson:"_id"`
	Kind                 string                        `bson:"kind,omitempty"`
	ParentSessionID      string                        `bson:"parent_session_id,omitempty"`
	ParentTaskID         string                        `bson:"parent_task_id,omitempty"`
	AgentDefinitionID    string                        `bson:"agent_definition_id,omitempty"`
	AgentDefinitionVer   int64                         `bson:"agent_definition_version,omitempty"`
	SystemInstruction    string                        `bson:"system_instruction,omitempty"`
	AllowedTools         []string                      `bson:"allowed_tools,omitempty"`
	EnforceToolAllowlist bool                          `bson:"enforce_tool_allowlist,omitempty"`
	PermissionCeiling    []tooldef.Permission          `bson:"permission_ceiling"`
	WorkspaceRoot        string                        `bson:"workspace_root,omitempty"`
	WorkspaceSandboxID   string                        `bson:"workspace_sandbox_id,omitempty"`
	MaxToolRounds        int                           `bson:"max_tool_rounds,omitempty"`
	Model                string                        `bson:"model"`
	AgentMode            string                        `bson:"agent_mode,omitempty"`
	PermissionMode       string                        `bson:"permission_mode"`
	ContextWindowK       int                           `bson:"context_window_k"`
	Summary              string                        `bson:"summary,omitempty"`
	CompactedMessages    int                           `bson:"compacted_messages,omitempty"`
	CompactionSourceHash string                        `bson:"compaction_source_hash,omitempty"`
	CompactionCheckpoint *CompactionCheckpointDocument `bson:"compaction_checkpoint,omitempty"`
	CompactedAt          *time.Time                    `bson:"compacted_at,omitempty"`
	Title                string                        `bson:"title"`
	ManualTitle          string                        `bson:"manual_title,omitempty"`
	TitleRevision        int64                         `bson:"title_revision,omitempty"`
	Usage                *TokenUsageDocument           `bson:"usage,omitempty"`
	LastUsage            *TokenUsageDocument           `bson:"last_usage,omitempty"`
	CurrentPlan          *PlanDocument                 `bson:"current_plan,omitempty"`
	RAGSettings          *RAGSettingsDocument          `bson:"rag_settings,omitempty"`
	GenerationSettings   *GenerationSettingsDocument   `bson:"generation_settings,omitempty"`
	StyleInstruction     string                        `bson:"style_instruction,omitempty"`
	Deleted              bool                          `bson:"deleted,omitempty"`
	DeletedAt            *time.Time                    `bson:"deleted_at,omitempty"`
	CreatedAt            time.Time                     `bson:"created_at"`
	UpdatedAt            time.Time                     `bson:"updated_at"`
}

type CompactionCheckpointDocument struct {
	Version            int                        `bson:"version"`
	SourceStartMessage int                        `bson:"source_start_message"`
	SourceEndMessage   int                        `bson:"source_end_message"`
	SourceHistoryHash  string                     `bson:"source_history_hash,omitempty"`
	Summary            string                     `bson:"summary"`
	SummaryData        *CompactionSummaryDocument `bson:"summary_data,omitempty"`
	CreatedAt          time.Time                  `bson:"created_at,omitempty"`
}

type CompactionSummaryDocument struct {
	CurrentGoal      string   `bson:"current_goal,omitempty"`
	Preferences      []string `bson:"preferences,omitempty"`
	Constraints      []string `bson:"constraints,omitempty"`
	Decisions        []string `bson:"decisions,omitempty"`
	CompletedWork    []string `bson:"completed_work,omitempty"`
	ModifiedFiles    []string `bson:"modified_files,omitempty"`
	ToolVerification []string `bson:"tool_verification,omitempty"`
	Problems         []string `bson:"problems,omitempty"`
	OpenTasks        []string `bson:"open_tasks,omitempty"`
	NextSteps        []string `bson:"next_steps,omitempty"`
	References       []string `bson:"references,omitempty"`
}

type MessageDocument struct {
	ID                    string                  `bson:"_id"`
	MessageID             string                  `bson:"message_id,omitempty"`
	SessionID             string                  `bson:"session_id"`
	Role                  string                  `bson:"role"`
	Content               string                  `bson:"content"`
	Reasoning             string                  `bson:"reasoning,omitempty"`
	ToolCallID            string                  `bson:"tool_call_id,omitempty"`
	ToolName              string                  `bson:"tool_name,omitempty"`
	ToolArguments         string                  `bson:"tool_arguments,omitempty"`
	ToolError             string                  `bson:"tool_error,omitempty"`
	ToolStatus            string                  `bson:"tool_status,omitempty"`
	ToolErrorCode         string                  `bson:"tool_error_code,omitempty"`
	ToolTruncated         bool                    `bson:"tool_truncated,omitempty"`
	ToolPromptContent     string                  `bson:"tool_prompt_content,omitempty"`
	ToolPromptError       string                  `bson:"tool_prompt_error,omitempty"`
	ToolPromptTruncated   bool                    `bson:"tool_prompt_truncated,omitempty"`
	SyntheticReason       string                  `bson:"synthetic_reason,omitempty"`
	SourceID              string                  `bson:"source_id,omitempty"`
	SourceKind            string                  `bson:"source_kind,omitempty"`
	SourceTaskID          string                  `bson:"source_task_id,omitempty"`
	PromptTokens          int                     `bson:"prompt_tokens,omitempty"`
	CompletionTokens      int                     `bson:"completion_tokens,omitempty"`
	TotalTokens           int                     `bson:"total_tokens,omitempty"`
	ReasoningTokens       int                     `bson:"reasoning_tokens,omitempty"`
	PromptCachedTokens    int                     `bson:"prompt_cached_tokens,omitempty"`
	PromptCacheReported   bool                    `bson:"prompt_cache_reported,omitempty"`
	PromptCacheIncomplete bool                    `bson:"prompt_cache_incomplete,omitempty"`
	Sequence              int64                   `bson:"sequence,omitempty"`
	CreatedAt             time.Time               `bson:"created_at"`
	ImageReceipts         []ImageReceiptDocument  `bson:"image_receipts,omitempty"`
	RequestContext        *RequestContextDocument `bson:"request_context,omitempty"`
	SkillPromptTokens     int                     `bson:"skill_prompt_tokens,omitempty"`
}

type ImageReceiptDocument struct {
	Version         int    `bson:"version"`
	AssetID         string `bson:"asset_id"`
	SHA256          string `bson:"sha256"`
	MIMEType        string `bson:"mime_type"`
	SourceMessageID string `bson:"source_message_id"`
	AnchorMessageID string `bson:"anchor_message_id"`
	ToolCallID      string `bson:"tool_call_id,omitempty"`
}

type RequestContextDocument struct {
	Model               string `bson:"model"`
	WindowTokens        int    `bson:"window_tokens"`
	MessageTokens       int    `bson:"message_tokens"`
	SystemTokens        int    `bson:"system_tokens"`
	SkillTokens         int    `bson:"skill_tokens"`
	MCPToolTokens       int    `bson:"mcp_tool_tokens"`
	OtherToolTokens     int    `bson:"other_tool_tokens"`
	OtherTokens         int    `bson:"other_tokens"`
	OutputReserveTokens int    `bson:"output_reserve_tokens"`
	SafetyReserveTokens int    `bson:"safety_reserve_tokens"`
}

type ToolCallReferenceDocument struct {
	ToolCallID string `bson:"tool_call_id"`
}

type AssetDocument struct {
	ID          string     `bson:"_id"`
	AssetID     string     `bson:"asset_id,omitempty"`
	BusinessID  string     `bson:"business_id,omitempty"`
	Checksum    string     `bson:"checksum,omitempty"`
	MaxVisits   int64      `bson:"max_visits,omitempty"`
	SessionID   string     `bson:"session_id"`
	RequestID   string     `bson:"request_id,omitempty"`
	ToolCallID  string     `bson:"tool_call_id,omitempty"`
	ToolName    string     `bson:"tool_name,omitempty"`
	LocalPath   string     `bson:"local_path,omitempty"`
	FileName    string     `bson:"file_name,omitempty"`
	ContentType string     `bson:"content_type,omitempty"`
	Size        int64      `bson:"size,omitempty"`
	ShortURL    string     `bson:"short_url,omitempty"`
	ShortCode   string     `bson:"short_code,omitempty"`
	ExpiresAt   *time.Time `bson:"expires_at,omitempty"`
	Deleted     bool       `bson:"deleted,omitempty"`
	DeletedAt   *time.Time `bson:"deleted_at,omitempty"`
	CreatedAt   time.Time  `bson:"created_at"`
}

type ModelConfigDocument struct {
	ID                         string                      `bson:"_id"`
	Name                       string                      `bson:"name"`
	Provider                   string                      `bson:"provider"`
	Protocol                   string                      `bson:"protocol,omitempty"`
	AuthType                   string                      `bson:"auth_type,omitempty"`
	BaseURL                    string                      `bson:"base_url"`
	APIKey                     string                      `bson:"api_key"`
	ModelName                  string                      `bson:"model_name"`
	Enabled                    bool                        `bson:"enabled"`
	IsDefault                  bool                        `bson:"is_default"`
	ContextWindowTokens        int                         `bson:"context_window_tokens,omitempty"`
	MaxOutputTokens            int                         `bson:"max_output_tokens,omitempty"`
	InputTypes                 []string                    `bson:"input_types,omitempty"`
	StructuredOutput           bool                        `bson:"structured_output"`
	NativeWebSearch            bool                        `bson:"native_web_search"`
	ConversationSystemMessages bool                        `bson:"conversation_system_messages"`
	ReasoningLevels            []string                    `bson:"reasoning_levels,omitempty"`
	ReasoningParameterMapping  string                      `bson:"reasoning_parameter_mapping,omitempty"`
	DefaultGenerationSettings  *GenerationSettingsDocument `bson:"default_generation_settings,omitempty"`
	CreatedAt                  time.Time                   `bson:"created_at"`
	UpdatedAt                  time.Time                   `bson:"updated_at"`
}

type ModelRouteGroupDocument struct {
	ID                string                          `bson:"_id"`
	Name              string                          `bson:"name"`
	Enabled           bool                            `bson:"enabled"`
	Strategy          string                          `bson:"strategy"`
	FallbackEnabled   bool                            `bson:"fallback_enabled"`
	Members           []string                        `bson:"members"`
	PlannerModelID    string                          `bson:"planner_model_id,omitempty"`
	PlannerFallbacks  []string                        `bson:"planner_fallbacks,omitempty"`
	ExecutorModelID   string                          `bson:"executor_model_id,omitempty"`
	ExecutorFallbacks []string                        `bson:"executor_fallbacks,omitempty"`
	IntentModelID     string                          `bson:"intent_model_id,omitempty"`
	IntentConfidence  float64                         `bson:"intent_confidence,omitempty"`
	IntentGroups      []ModelRouteIntentGroupDocument `bson:"intent_groups,omitempty"`
	Rules             []ModelRouteRuleDocument        `bson:"rules,omitempty"`
	CreatedAt         time.Time                       `bson:"created_at"`
	UpdatedAt         time.Time                       `bson:"updated_at"`
}

type ModelRouteIntentGroupDocument struct {
	ID          string   `bson:"id"`
	Name        string   `bson:"name"`
	Description string   `bson:"description,omitempty"`
	Examples    []string `bson:"examples,omitempty"`
}

type ModelRouteRuleDocument struct {
	ID            string                            `bson:"id"`
	Name          string                            `bson:"name"`
	Priority      int                               `bson:"priority"`
	MatchMode     string                            `bson:"match_mode"`
	TargetModelID string                            `bson:"target_model_id"`
	Conditions    []ModelRouteRuleConditionDocument `bson:"conditions"`
}

type ModelRouteRuleConditionDocument struct {
	Type  string `bson:"type"`
	Value string `bson:"value,omitempty"`
}

type GenerationSettingsDocument struct {
	Temperature     *float64 `bson:"temperature,omitempty"`
	TopP            *float64 `bson:"top_p,omitempty"`
	MaxOutputTokens *int     `bson:"max_output_tokens,omitempty"`
	ReasoningLevel  *string  `bson:"reasoning_level,omitempty"`
}

type RAGSettingsDocument struct {
	Mode             string   `bson:"mode"`
	KnowledgeBaseIDs []string `bson:"knowledge_base_ids,omitempty"`
	CategoryIDs      []string `bson:"category_ids,omitempty"`
	TopK             int      `bson:"top_k"`
}

type TokenUsageDocument struct {
	PromptTokens          int  `bson:"prompt_tokens,omitempty"`
	CompletionTokens      int  `bson:"completion_tokens,omitempty"`
	TotalTokens           int  `bson:"total_tokens,omitempty"`
	ReasoningTokens       int  `bson:"reasoning_tokens,omitempty"`
	PromptCachedTokens    int  `bson:"prompt_cached_tokens,omitempty"`
	PromptCacheReported   bool `bson:"prompt_cache_reported,omitempty"`
	PromptCacheIncomplete bool `bson:"prompt_cache_incomplete,omitempty"`
	Available             bool `bson:"available,omitempty"`
}

type PlanDocument struct {
	ID         string             `bson:"id"`
	SessionID  string             `bson:"session_id"`
	Goal       string             `bson:"goal,omitempty"`
	Status     string             `bson:"status"`
	Revision   int64              `bson:"revision,omitempty"`
	RawContent string             `bson:"raw_content,omitempty"`
	Steps      []PlanStepDocument `bson:"steps,omitempty"`
	CreatedAt  time.Time          `bson:"created_at"`
	UpdatedAt  time.Time          `bson:"updated_at"`
}

type PlanStepDocument struct {
	ID           string     `bson:"id"`
	Order        int        `bson:"order"`
	Title        string     `bson:"title"`
	Description  string     `bson:"description,omitempty"`
	Dependencies []string   `bson:"dependencies,omitempty"`
	Status       string     `bson:"status"`
	RetryCount   int        `bson:"retry_count,omitempty"`
	MaxRetries   int        `bson:"max_retries,omitempty"`
	LastError    string     `bson:"last_error,omitempty"`
	AgentTaskID  string     `bson:"agent_task_id,omitempty"`
	StartedAt    *time.Time `bson:"started_at,omitempty"`
	CompletedAt  *time.Time `bson:"completed_at,omitempty"`
}

type ImageModelConfigDocument struct {
	ID        string    `bson:"_id"`
	Name      string    `bson:"name"`
	Provider  string    `bson:"provider"`
	Protocol  string    `bson:"protocol"`
	AuthType  string    `bson:"auth_type"`
	BaseURL   string    `bson:"base_url,omitempty"`
	APIKey    string    `bson:"api_key,omitempty"`
	ModelName string    `bson:"model_name"`
	Enabled   bool      `bson:"enabled"`
	IsDefault bool      `bson:"is_default"`
	CreatedAt time.Time `bson:"created_at"`
	UpdatedAt time.Time `bson:"updated_at"`
}
