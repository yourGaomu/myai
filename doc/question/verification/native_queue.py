"""Run the production Connection.offer method outside Android with a local Java 17+ runtime."""
from pathlib import Path
from tempfile import TemporaryDirectory
import subprocess
import re

base = Path(__file__).resolve().parent
for client in ('mobile', 'tabilepie'):
    source = (base.parents[2] / client / 'plugins/relay-foreground-service/RelayForegroundService.java').read_text(encoding='utf8')
    limits = re.findall(r'private static final int MAX_QUEUED_\w+ = [^;]+;', source)
    start = source.index('    boolean offer(String message) {')
    end = source.index('\n    }', start) + len('\n    }')
    assert len(limits) == 2
    java = '''import java.util.ArrayDeque;
class QueueReview {
  final ArrayDeque<String> messages = new ArrayDeque<>();
  boolean authenticated = true;
  int bufferedChars;
''' + '\n'.join(limits) + '\n' + source[start:end] + '''
  public static void main(String[] args) {
    QueueReview q = new QueueReview();
    if (!q.offer("completion")) throw new AssertionError();
    for (int i=1; i<MAX_QUEUED_MESSAGES; i++) if (!q.offer("update-"+i)) throw new AssertionError();
    if (q.offer("overflow") || !"completion".equals(q.messages.peekFirst())) throw new AssertionError();
    q = new QueueReview();
    if (!q.offer("x".repeat(MAX_QUEUED_CHARS)) || q.offer("y") || q.bufferedChars != MAX_QUEUED_CHARS) throw new AssertionError();
    System.out.println("count and character overflow rejected, oldest retained");
  }
}
'''
    with TemporaryDirectory(dir=base) as temp:
        target = Path(temp) / 'QueueReview.java'
        target.write_text(java, encoding='utf8')
        print(client, subprocess.check_output(['java', str(target)], text=True, timeout=15).strip())
