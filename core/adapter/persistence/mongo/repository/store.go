package repository

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"go.mongodb.org/mongo-driver/v2/bson"
	gomongo "go.mongodb.org/mongo-driver/v2/mongo"
	"go.mongodb.org/mongo-driver/v2/mongo/options"

	mongomapper "myai/core/adapter/persistence/mongo/mapper"
	"myai/core/adapter/persistence/mongo/po"
	mongotemplate "myai/core/adapter/persistence/mongo/template"
	domainimagemodel "myai/core/domain/imagemodel"
	domainmodel "myai/core/domain/model"
	repository "myai/core/port/repository"
	"myai/core/session"
)

const (
	sessionsCollection          = "sessions"
	messagesCollection          = "messages"
	modelConfigsCollection      = "model_configs"
	imageModelConfigsCollection = "image_model_configs"
	assetsCollection            = "assets"
	messageSourceIndexName      = "messages_session_source_unique"
)

type Store struct {
	// Store 实现应用层仓库接口；所有 Mongo 通用 CRUD 通过 template 统一封装。
	template mongotemplate.Operations
	database *gomongo.Database
}

func New(client *gomongo.Client, database string) *Store {
	if client == nil || database == "" {
		panic("mongo database not exist")
	}
	target := client.Database(database)
	return &Store{template: mongotemplate.New(target), database: target}
}

func NewWithTemplate(template mongotemplate.Operations) *Store {
	if template == nil {
		template = mongotemplate.New(nil)
	}
	return &Store{template: template}
}

// EnsureIndexes creates the identity index used by generated inter-agent
// messages. Only messages with a non-empty SourceID participate in the
// uniqueness constraint; ordinary chat messages are intentionally excluded.
func (m *Store) EnsureIndexes(ctx context.Context) error {
	if m == nil || m.database == nil {
		return errors.New("mongo chat database is nil")
	}
	indexes := m.database.Collection(messagesCollection).Indexes()
	if err := removeLegacyMessageSourceIndexes(ctx, indexes); err != nil {
		return fmt.Errorf("remove legacy message source indexes: %w", err)
	}
	_, err := indexes.CreateOne(ctx, gomongo.IndexModel{
		Keys: bson.D{{Key: "session_id", Value: 1}, {Key: "source_id", Value: 1}},
		Options: options.Index().SetName(messageSourceIndexName).SetUnique(true).SetPartialFilterExpression(bson.M{
			// MongoDB partial indexes do not support $ne/$not here. A string
			// greater-than comparison excludes null and the empty string while
			// retaining every valid non-empty SourceID.
			"source_id": bson.M{"$gt": ""},
		}),
	})
	if err != nil {
		return err
	}
	_, err = m.database.Collection(assetsCollection).Indexes().CreateOne(ctx, gomongo.IndexModel{
		Keys:    bson.D{{Key: "session_id", Value: 1}, {Key: "asset_id", Value: 1}},
		Options: options.Index().SetName("assets_session_asset"),
	})
	return err
}

func removeLegacyMessageSourceIndexes(ctx context.Context, indexes gomongo.IndexView) error {
	specifications, err := indexes.ListSpecifications(ctx)
	if err != nil {
		var commandErr gomongo.CommandError
		if errors.As(err, &commandErr) && commandErr.Code == 26 {
			return nil
		}
		return err
	}
	for _, specification := range specifications {
		if !shouldRemoveMessageSourceIndex(specification.Name, specification.KeysDocument) {
			continue
		}
		// Only the known legacy index is a migration target. Never drop the
		// current identity index or indexes managed by an operator.
		if err := indexes.DropOne(ctx, specification.Name); err != nil {
			var commandErr gomongo.CommandError
			if errors.As(err, &commandErr) && (commandErr.Code == 27 || commandErr.Code == 26) {
				continue
			}
			return err
		}
	}
	return nil
}

func shouldRemoveMessageSourceIndex(name string, keys bson.Raw) bool {
	return name == "session_id_1_source_id_1" && isMessageSourceIndex(keys)
}

func isMessageSourceIndex(raw bson.Raw) bool {
	var keys bson.D
	if err := bson.Unmarshal(raw, &keys); err != nil || len(keys) != 2 {
		return false
	}
	return (keys[0].Key == "session_id" && keys[1].Key == "source_id") ||
		(keys[0].Key == "source_id" && keys[1].Key == "session_id")
}

func activeSessionFilter() bson.M {
	return bson.M{"$or": bson.A{
		bson.M{"deleted": bson.M{"$exists": false}},
		bson.M{"deleted": false},
	}}
}

func userSessionFilter() bson.M {
	return bson.M{"$or": bson.A{
		bson.M{"kind": bson.M{"$exists": false}},
		bson.M{"kind": ""},
		bson.M{"kind": string(session.KindUser)},
	}}
}

func (m *Store) GetSession(ctx context.Context, sessionID string) (repository.SessionRecord, error) {
	filter := activeSessionFilter()
	filter["_id"] = sessionID
	return m.getSession(ctx, filter)
}

func (m *Store) GetSessionIncludingDeleted(ctx context.Context, sessionID string) (repository.SessionRecord, error) {
	return m.getSession(ctx, bson.M{"_id": sessionID})
}

func (m *Store) getSession(ctx context.Context, filter bson.M) (repository.SessionRecord, error) {
	var session po.SessionDocument
	err := m.template.FindOne(ctx, sessionsCollection, filter, &session)
	if err != nil {
		return repository.SessionRecord{}, repositoryError(err)
	}
	return mongomapper.SessionRecordFromDocument(session), nil
}

func (m *Store) RenameSession(ctx context.Context, sessionID string, title string) (repository.SessionRecord, error) {
	updater, ok := m.template.(mongotemplate.FindOneAndUpdater)
	if !ok {
		return repository.SessionRecord{}, errors.New("mongo template does not support atomic session rename")
	}
	filter := bson.M{"_id": sessionID, "$and": bson.A{userSessionFilter(), activeSessionFilter()}}
	var document po.SessionDocument
	// Return this write's post-image so a concurrent rename cannot change the
	// revision or title reported for this request.
	err := updater.FindOneAndUpdate(ctx, sessionsCollection, filter, bson.M{
		"$set": bson.M{"manual_title": title},
		"$inc": bson.M{"title_revision": int64(1)},
	}, &document, options.FindOneAndUpdate().SetReturnDocument(options.After))
	if err != nil {
		return repository.SessionRecord{}, repositoryError(err)
	}
	return mongomapper.SessionRecordFromDocument(document), nil
}

func (m *Store) SaveSession(ctx context.Context, session repository.SessionRecord) error {
	document := mongomapper.SessionDocumentFromRecord(session)
	setValues := bson.M{
		"kind":                     document.Kind,
		"parent_session_id":        document.ParentSessionID,
		"parent_task_id":           document.ParentTaskID,
		"agent_definition_id":      document.AgentDefinitionID,
		"agent_definition_version": document.AgentDefinitionVer,
		"system_instruction":       document.SystemInstruction,
		"allowed_tools":            document.AllowedTools,
		"enforce_tool_allowlist":   document.EnforceToolAllowlist,
		"permission_ceiling":       document.PermissionCeiling,
		"workspace_root":           document.WorkspaceRoot,
		"workspace_sandbox_id":     document.WorkspaceSandboxID,
		"max_tool_rounds":          document.MaxToolRounds,
		"model":                    document.Model,
		"agent_mode":               document.AgentMode,
		"permission_mode":          document.PermissionMode,
		"context_window_k":         document.ContextWindowK,
		"summary":                  document.Summary,
		"compacted_messages":       document.CompactedMessages,
		"compaction_source_hash":   document.CompactionSourceHash,
		"compacted_at":             document.CompactedAt,
		"title":                    document.Title,
		"usage":                    document.Usage,
		"last_usage":               document.LastUsage,
		"current_plan":             document.CurrentPlan,
		"updated_at":               document.UpdatedAt,
	}
	update := bson.M{
		"$set": setValues,
		"$setOnInsert": bson.M{
			"_id":        document.ID,
			"deleted":    false,
			"created_at": document.CreatedAt,
		},
	}
	unsetValues := bson.M{}
	if document.CompactionCheckpoint == nil {
		unsetValues["compaction_checkpoint"] = ""
	} else {
		setValues["compaction_checkpoint"] = document.CompactionCheckpoint
	}
	if document.GenerationSettings == nil {
		unsetValues["generation_settings"] = ""
	} else {
		setValues["generation_settings"] = document.GenerationSettings
	}
	if document.RAGSettings == nil {
		unsetValues["rag_settings"] = ""
	} else {
		setValues["rag_settings"] = document.RAGSettings
	}
	if document.StyleInstruction == "" {
		unsetValues["style_instruction"] = ""
	} else {
		setValues["style_instruction"] = document.StyleInstruction
	}
	if len(unsetValues) > 0 {
		update["$unset"] = unsetValues
	}
	// 使用 upsert 保证新会话和已有会话走同一写入路径；created_at 只在首次插入时设置。
	_, err := m.template.UpdateOne(
		ctx,
		sessionsCollection,
		bson.M{"_id": document.ID},
		update,
		options.UpdateOne().SetUpsert(true),
	)
	return err
}

func (m *Store) MarkSessionDeleted(ctx context.Context, sessionID string, deletedAt time.Time) error {
	_, err := m.template.UpdateOne(
		ctx,
		sessionsCollection,
		bson.M{"_id": sessionID},
		bson.M{"$set": bson.M{
			"deleted":    true,
			"deleted_at": deletedAt,
			"updated_at": deletedAt,
		}},
	)
	return err
}

func (m *Store) MarkSessionRestored(ctx context.Context, sessionID string, restoredAt time.Time) error {
	_, err := m.template.UpdateOne(
		ctx,
		sessionsCollection,
		bson.M{"_id": sessionID, "deleted": true},
		bson.M{
			"$set": bson.M{
				"deleted":    false,
				"updated_at": restoredAt,
			},
			"$unset": bson.M{
				"deleted_at": "",
			},
		},
	)
	return err
}

func (m *Store) SaveConfig(ctx context.Context, model domainmodel.Config) error {
	document := mongomapper.ModelConfigDocumentFromDomain(model)
	setValues := bson.M{
		"name":                         document.Name,
		"provider":                     document.Provider,
		"protocol":                     document.Protocol,
		"auth_type":                    document.AuthType,
		"base_url":                     document.BaseURL,
		"api_key":                      document.APIKey,
		"model_name":                   document.ModelName,
		"enabled":                      document.Enabled,
		"is_default":                   document.IsDefault,
		"context_window_tokens":        document.ContextWindowTokens,
		"max_output_tokens":            document.MaxOutputTokens,
		"input_types":                  document.InputTypes,
		"structured_output":            document.StructuredOutput,
		"native_web_search":            document.NativeWebSearch,
		"conversation_system_messages": document.ConversationSystemMessages,
		"reasoning_levels":             document.ReasoningLevels,
		"reasoning_parameter_mapping":  document.ReasoningParameterMapping,
		"updated_at":                   document.UpdatedAt,
	}
	update := bson.M{
		"$set": setValues,
		"$setOnInsert": bson.M{
			"_id":        document.ID,
			"created_at": document.CreatedAt,
		},
	}
	if document.DefaultGenerationSettings == nil {
		update["$unset"] = bson.M{"default_generation_settings": ""}
	} else {
		setValues["default_generation_settings"] = document.DefaultGenerationSettings
	}
	_, err := m.template.UpdateOne(
		ctx,
		modelConfigsCollection,
		bson.M{"_id": document.ID},
		update,
		options.UpdateOne().SetUpsert(true),
	)
	return err
}

func (m *Store) GetConfig(ctx context.Context, modelID string) (domainmodel.Config, error) {
	var document po.ModelConfigDocument
	if err := m.template.FindOne(ctx, modelConfigsCollection, bson.M{"_id": modelID}, &document); err != nil {
		return domainmodel.Config{}, repositoryError(err)
	}
	return mongomapper.ModelConfigDomainFromDocument(document), nil
}

func (m *Store) DeleteConfig(ctx context.Context, modelID string) error {
	result, err := m.template.DeleteMany(ctx, modelConfigsCollection, bson.M{"_id": modelID})
	if err != nil {
		return err
	}
	if result.DeletedCount == 0 {
		return repository.ErrNotFound
	}
	return nil
}

func (m *Store) SaveMessage(ctx context.Context, message repository.MessageRecord) error {
	document := mongomapper.MessageDocumentFromRecord(message)
	if document.ID == "" || document.SessionID == "" {
		return errors.New("message identity is required")
	}
	encoded, err := bson.Marshal(document)
	if err != nil {
		return err
	}
	filter := bson.D{}
	if err = bson.Unmarshal(encoded, &filter); err != nil {
		return err
	}
	// Optional metadata omitted from BSON still participates in identity. An old
	// payload must not match a stored row carrying receipts or request estimates.
	if len(document.ImageReceipts) == 0 {
		filter = append(filter, bson.E{Key: "image_receipts", Value: bson.M{"$exists": false}})
	}
	if document.RequestContext == nil {
		filter = append(filter, bson.E{Key: "request_context", Value: bson.M{"$exists": false}})
	}
	if document.SkillPromptTokens == 0 {
		filter = append(filter, bson.E{Key: "skill_prompt_tokens", Value: bson.M{"$exists": false}})
	}
	// Same-ID retries are harmless; a differing immutable payload fails the
	// unique _id constraint instead of overwriting.
	_, err = m.template.UpdateOne(ctx, messagesCollection, filter, bson.M{"$setOnInsert": document}, options.UpdateOne().SetUpsert(true))
	if gomongo.IsDuplicateKeyError(err) {
		return repository.ErrConflict
	}
	return err
}

func (m *Store) SaveAsset(ctx context.Context, asset repository.AssetRecord) error {
	document := mongomapper.AssetDocumentFromRecord(asset)
	if document.ID == "" {
		return errors.New("asset identity is required")
	}
	encoded, err := bson.Marshal(document)
	if err != nil {
		return err
	}
	filter := bson.M{}
	if err = bson.Unmarshal(encoded, &filter); err != nil {
		return err
	}
	_, err = m.template.UpdateOne(ctx, assetsCollection, filter, bson.M{"$setOnInsert": document}, options.UpdateOne().SetUpsert(true))
	if gomongo.IsDuplicateKeyError(err) {
		return repository.ErrConflict
	}
	return err
}

func (m *Store) ClearMessages(ctx context.Context, sessionID string) error {
	_, err := m.template.DeleteMany(ctx, messagesCollection, bson.M{"session_id": sessionID})
	return err
}

func (m *Store) ListSessions(ctx context.Context) ([]repository.SessionRecord, error) {
	return m.ListSessionsWithDeleted(ctx, false)
}

func (m *Store) ListSessionsWithDeleted(ctx context.Context, includeDeleted bool) ([]repository.SessionRecord, error) {
	deletedFilter := activeSessionFilter()
	if includeDeleted {
		deletedFilter = bson.M{"deleted": true}
	}
	filter := bson.M{"$and": bson.A{userSessionFilter(), deletedFilter}}

	var documents []po.SessionDocument
	err := m.template.FindAll(
		ctx,
		sessionsCollection,
		filter,
		&documents,
		options.Find().SetSort(bson.D{{Key: "updated_at", Value: -1}}),
	)
	if err != nil {
		return nil, err
	}
	sessions := make([]repository.SessionRecord, 0, len(documents))
	for _, document := range documents {
		sessions = append(sessions, mongomapper.SessionRecordFromDocument(document))
	}
	return sessions, nil
}

func (m *Store) ListConfigs(ctx context.Context) ([]domainmodel.Config, error) {
	var documents []po.ModelConfigDocument
	err := m.template.FindAll(
		ctx,
		modelConfigsCollection,
		bson.M{},
		&documents,
		options.Find().SetSort(bson.D{
			{Key: "is_default", Value: -1},
			{Key: "updated_at", Value: -1},
		}),
	)
	if err != nil {
		return nil, err
	}
	models := make([]domainmodel.Config, 0, len(documents))
	for _, document := range documents {
		models = append(models, mongomapper.ModelConfigDomainFromDocument(document))
	}
	return models, nil
}

func (m *Store) ListMessages(ctx context.Context, sessionID string) ([]repository.MessageRecord, error) {
	var documents []po.MessageDocument
	err := m.template.FindAll(
		ctx,
		messagesCollection,
		bson.M{"session_id": sessionID},
		&documents,
		options.Find().SetSort(messageSort(1)),
	)
	if err != nil {
		return nil, err
	}
	messages := make([]repository.MessageRecord, 0, len(documents))
	for _, document := range documents {
		messages = append(messages, mongomapper.MessageRecordFromDocument(document))
	}
	return messages, nil
}

func (m *Store) GetMessageHistoryMeta(ctx context.Context, sessionID string) (repository.MessageHistoryMeta, error) {
	filter := visibleMessageFilter(sessionID)
	count, err := m.template.Count(ctx, messagesCollection, filter)
	if err != nil {
		return repository.MessageHistoryMeta{}, repositoryError(err)
	}

	meta := repository.MessageHistoryMeta{
		SessionID:      sessionID,
		MessageCount:   count,
		HistoryVersion: count,
	}
	if count == 0 {
		return meta, nil
	}

	var last po.MessageDocument
	err = m.template.FindOne(
		ctx,
		messagesCollection,
		filter,
		&last,
		options.FindOne().SetSort(messageSort(-1)),
	)
	if err != nil {
		return repository.MessageHistoryMeta{}, err
	}

	meta.LastMessageID = last.ID
	meta.LastMessageCreatedAt = &last.CreatedAt
	if last.Sequence > meta.HistoryVersion {
		meta.HistoryVersion = last.Sequence
	}
	return meta, nil
}

func visibleMessageFilter(sessionID string) bson.M {
	return bson.M{
		"session_id": sessionID,
		"$or": []bson.M{
			{"synthetic_reason": bson.M{"$exists": false}},
			{"synthetic_reason": ""},
		},
	}
}

func messageSort(direction int) bson.D {
	return bson.D{
		{Key: "sequence", Value: direction},
		{Key: "created_at", Value: direction},
		{Key: "_id", Value: direction},
	}
}

func repositoryError(err error) error {
	if errors.Is(err, mongotemplate.ErrNotFound) {
		return repository.ErrNotFound
	}
	return err
}

func (m *Store) ListMessagesAfter(ctx context.Context, sessionID string, afterMessageID string, limit int) ([]repository.MessageRecord, bool, error) {
	if limit <= 0 || limit > 300 {
		limit = 100
	}

	filter := visibleMessageFilter(sessionID)
	afterMessageID = strings.TrimSpace(afterMessageID)
	if afterMessageID != "" {
		var cursor po.MessageDocument
		cursorFilter := bson.M{
			"_id":        afterMessageID,
			"session_id": sessionID,
			"$or": bson.A{
				bson.M{"synthetic_reason": bson.M{"$exists": false}},
				bson.M{"synthetic_reason": ""},
			},
		}
		if err := m.template.FindOne(ctx, messagesCollection, cursorFilter, &cursor); err != nil {
			if errors.Is(err, mongotemplate.ErrNotFound) {
				return nil, true, nil
			}
			return nil, false, repositoryError(err)
		}
		filter = bson.M{"$and": bson.A{filter, messageAfterFilter(cursor)}}
	}

	var documents []po.MessageDocument
	if err := m.template.FindAll(
		ctx,
		messagesCollection,
		filter,
		&documents,
		options.Find().SetSort(messageSort(1)).SetLimit(int64(limit)),
	); err != nil {
		return nil, false, err
	}
	messages := make([]repository.MessageRecord, 0, len(documents))
	for _, document := range documents {
		messages = append(messages, mongomapper.MessageRecordFromDocument(document))
	}
	return messages, false, nil
}

func messageAfterFilter(cursor po.MessageDocument) bson.M {
	sameSequence := bson.M{"sequence": cursor.Sequence}
	if cursor.Sequence == 0 {
		sameSequence = bson.M{"$or": bson.A{
			bson.M{"sequence": bson.M{"$exists": false}},
			bson.M{"sequence": 0},
		}}
	}
	return bson.M{"$or": bson.A{
		bson.M{"sequence": bson.M{"$gt": cursor.Sequence}},
		bson.M{"$and": bson.A{
			sameSequence,
			bson.M{"$or": bson.A{
				bson.M{"created_at": bson.M{"$gt": cursor.CreatedAt}},
				bson.M{"created_at": cursor.CreatedAt, "_id": bson.M{"$gt": cursor.ID}},
			}},
		}},
	}}
}

func (m *Store) FindSessionAttachment(ctx context.Context, sessionID, assetID string) (repository.AssetRecord, error) {
	if sessionID == "" || assetID == "" {
		return repository.AssetRecord{}, repository.ErrNotFound
	}
	filter := bson.M{
		"session_id": sessionID,
		"asset_id":   assetID,
		"tool_name":  bson.M{"$in": bson.A{repository.AssetSourceUpload, repository.AssetSourceAttachImage, repository.AssetSourceShareFile, repository.AssetSourceGenerateImage}},
		"deleted":    bson.M{"$ne": true},
		"deleted_at": nil,
	}
	var document po.AssetDocument
	if err := m.template.FindOne(ctx, assetsCollection, filter, &document); err != nil {
		return repository.AssetRecord{}, repositoryError(err)
	}
	return mongomapper.AssetRecordFromDocument(document), nil
}

func (m *Store) ListAssets(ctx context.Context, sessionID string, limit int) ([]repository.AssetRecord, error) {
	filter := bson.M{
		"$or": bson.A{
			bson.M{"deleted": bson.M{"$exists": false}},
			bson.M{"deleted": false},
		},
	}
	if sessionID != "" {
		filter["session_id"] = sessionID
	}
	if limit <= 0 || limit > 200 {
		limit = 100
	}

	var documents []po.AssetDocument
	err := m.template.FindAll(
		ctx,
		assetsCollection,
		filter,
		&documents,
		options.Find().
			SetSort(bson.D{{Key: "created_at", Value: -1}}).
			SetLimit(int64(limit)),
	)
	if err != nil {
		return nil, err
	}
	assets := make([]repository.AssetRecord, 0, len(documents))
	for _, document := range documents {
		assets = append(assets, mongomapper.AssetRecordFromDocument(document))
	}
	return assets, nil
}

func (m *Store) Save(ctx context.Context, config domainimagemodel.Config) error {
	document := bson.M{"name": config.Name, "provider": config.Provider, "protocol": string(config.Protocol), "auth_type": string(config.AuthType), "base_url": config.BaseURL, "api_key": config.APIKey, "model_name": config.ModelName, "enabled": config.Enabled, "is_default": config.IsDefault, "created_at": config.CreatedAt, "updated_at": config.UpdatedAt}
	_, err := m.template.UpdateOne(ctx, imageModelConfigsCollection, bson.M{"_id": config.ID}, bson.M{"$set": document}, options.UpdateOne().SetUpsert(true))
	return err
}

func (m *Store) Get(ctx context.Context, id string) (domainimagemodel.Config, error) {
	var document po.ImageModelConfigDocument
	if err := m.template.FindOne(ctx, imageModelConfigsCollection, bson.M{"_id": id}, &document); err != nil {
		return domainimagemodel.Config{}, repositoryError(err)
	}
	return imageModelConfigFromDocument(document), nil
}

func (m *Store) List(ctx context.Context) ([]domainimagemodel.Config, error) {
	var documents []po.ImageModelConfigDocument
	if err := m.template.FindAll(ctx, imageModelConfigsCollection, bson.M{}, &documents, options.Find().SetSort(bson.D{{Key: "_id", Value: 1}})); err != nil {
		return nil, repositoryError(err)
	}
	configs := make([]domainimagemodel.Config, 0, len(documents))
	for _, document := range documents {
		configs = append(configs, imageModelConfigFromDocument(document))
	}
	return configs, nil
}

func (m *Store) Delete(ctx context.Context, id string) error {
	result, err := m.template.DeleteMany(ctx, imageModelConfigsCollection, bson.M{"_id": id})
	if err != nil {
		return repositoryError(err)
	}
	if result.DeletedCount == 0 {
		return repository.ErrNotFound
	}
	return nil
}

func imageModelConfigFromDocument(document po.ImageModelConfigDocument) domainimagemodel.Config {
	return domainimagemodel.Config{ID: document.ID, Name: document.Name, Provider: document.Provider, Protocol: domainimagemodel.Protocol(document.Protocol), AuthType: domainimagemodel.AuthType(document.AuthType), BaseURL: document.BaseURL, APIKey: document.APIKey, ModelName: document.ModelName, Enabled: document.Enabled, IsDefault: document.IsDefault, CreatedAt: document.CreatedAt, UpdatedAt: document.UpdatedAt}
}
