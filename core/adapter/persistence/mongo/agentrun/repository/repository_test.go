package repository

import (
	"context"
	"reflect"
	"testing"

	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo/options"

	mongotemplate "myai/core/adapter/persistence/mongo/template"
)

type runListOperations struct {
	mongotemplate.Operations
	collection string
	filter     any
}

func (operations *runListOperations) FindAll(_ context.Context, collection string, filter any, _ any, _ ...options.Lister[options.FindOptions]) error {
	operations.collection, operations.filter = collection, filter
	return nil
}

func TestListRunningRequiresOwnerForMongoRecovery(t *testing.T) {
	operations := &runListOperations{}
	repository := &Repository{template: operations}
	if _, err := repository.ListRunning(context.Background(), " "); err == nil {
		t.Fatal("unscoped Mongo recovery was accepted")
	}
	if operations.collection != "" {
		t.Fatalf("unscoped recovery reached Mongo: %s %#v", operations.collection, operations.filter)
	}
}

func TestListRunningScopesRecoveryToOwner(t *testing.T) {
	operations := &runListOperations{}
	repository := &Repository{template: operations}
	if _, err := repository.ListRunning(context.Background(), "runtime-a"); err != nil {
		t.Fatal(err)
	}
	filter, ok := operations.filter.(bson.M)
	if !ok {
		t.Fatalf("query has unexpected type %T", operations.filter)
	}
	if operations.collection != runsCollection || filter["owner_id"] != "runtime-a" || filter["status"] != "running" {
		t.Fatalf("recovery query is not owner-scoped: collection=%s filter=%#v", operations.collection, filter)
	}
}

func TestListRunsByIDsScopesAndNormalizesIDs(t *testing.T) {
	operations := &runListOperations{}
	repository := &Repository{template: operations}
	if _, err := repository.ListRunsByIDs(context.Background(), " session ", []string{" old-run ", "old-run", ""}); err != nil {
		t.Fatal(err)
	}
	filter, ok := operations.filter.(bson.M)
	if !ok {
		t.Fatalf("query has unexpected type %T", operations.filter)
	}
	if operations.collection != runsCollection || filter["session_id"] != "session" {
		t.Fatalf("query escaped the session scope: collection=%s filter=%#v", operations.collection, filter)
	}
	wantIDs := bson.M{"$in": []string{"old-run"}}
	if !reflect.DeepEqual(filter["_id"], wantIDs) {
		t.Fatalf("run IDs were not normalized and deduplicated: %#v", filter["_id"])
	}
}
