package pendinginput

import (
	"fmt"
	"testing"
)

func TestReviewRequeueAfterRefill(t *testing.T) {
	q := NewQueue()
	if err := q.EnqueueNextTurn("s", "old", "original"); err != nil {
		t.Fatal(err)
	}
	claimed := q.DrainIdentified("s")
	for i := 0; i < MaxPendingMessages; i++ {
		if err := q.EnqueueNextTurn("s", fmt.Sprint(i), "new"); err != nil {
			t.Fatal(err)
		}
	}
	err := q.RequeueIdentified("s", claimed)
	_, inflight := q.inflight["s"]["old"]
	queued := findPendingItem(q.messages["s"], "old") != nil
	t.Logf("requeue=%v, original still in-flight=%v queued=%v", err, inflight, queued)
	if err == nil || queued || !inflight {
		t.Fatal("failed rollback lost claim")
	}
	q.Drain("s")
	if err:=q.RequeueIdentified("s",claimed);err!=nil{t.Fatal(err)}
	if got:=q.DrainIdentified("s");len(got)!=1 || got[0].ID!="old" {t.Fatalf("lost retry: %v",got)}
}
