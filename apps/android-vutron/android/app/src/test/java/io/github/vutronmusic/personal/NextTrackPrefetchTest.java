package io.github.vutronmusic.personal;
import org.junit.Test;
import org.json.*;
import static org.junit.Assert.*;
public class NextTrackPrefetchTest {
    @Test public void windowUsesRelativeMediaTimeAndTheActualSpeed() {
        assertFalse(NextTrackPrefetch.inWindow(-1,0,1f));
        assertFalse(NextTrackPrefetch.inWindow(1499,10000,1f));
        assertTrue(NextTrackPrefetch.inWindow(1500,10000,1f));
        assertFalse(NextTrackPrefetch.inWindow(1499,0,1f));
        assertTrue(NextTrackPrefetch.inWindow(1500,0,1f));
        assertTrue(NextTrackPrefetch.inWindow(1500,-1,1f));
        for (float speed : new float[]{.5f,1f,1.25f,2f}) {
            int start=240000-(int)(30000*speed);
            assertFalse(NextTrackPrefetch.inWindow(start-1,240000,speed));
            assertTrue(NextTrackPrefetch.inWindow(start,240000,speed));
        }
    }

    @Test public void networkIsCheckedUntilAllowedAndNeverAgainForTheSameSignature() throws Exception {
        NextTrackPrefetch.QueueSignature signature=new NextTrackPrefetch.QueueSignature();
        PlaybackQueue.Snapshot queue=PlaybackQueue.create(new JSONArray("[{\"id\":1},{\"id\":2}]"),0);
        assertFalse(signature.claim(queue,7,0,()->false));
        assertTrue(signature.claim(queue,7,0,()->true));
        assertFalse(signature.claim(queue,7,0,()->{throw new AssertionError("duplicate network check");}));
        assertFalse(signature.claim(queue,8,0,()->false));
        assertFalse(signature.claim(queue,7,0,()->{throw new AssertionError("lost previous claim");}));
        assertTrue(signature.claim(queue,8,0,()->true));
    }

    @Test public void unchangedQueueSkipsRepeatedPeeksAndMutationsReenableIt() throws Exception {
        NextTrackPrefetch.QueueSignature signature=new NextTrackPrefetch.QueueSignature();
        PlaybackQueue.Snapshot queue=PlaybackQueue.create(new JSONArray("[{\"id\":1},{\"id\":2}]"),0);
        int peeks=0;
        for(int second=0;second<60;second++) if(signature.claim(queue,7,0,()->true)) {
            assertEquals(2,queue.peekNext(0,true,0).getLong("id"));peeks++;
        }
        assertEquals(1,peeks);
        PlaybackQueue.Snapshot inserted=queue.appendNext(new JSONObject().put("id",3));
        assertTrue(signature.claim(inserted,7,0,()->true));
        assertFalse(signature.claim(inserted,7,0,()->true));
        PlaybackQueue.Snapshot fresh=new PlaybackQueue.Snapshot("new-token",inserted.songs,0,inserted.upNext);
        assertTrue(signature.claim(fresh,7,0,()->true));
        signature.clear();assertTrue(signature.claim(fresh,7,0,()->true));
        assertTrue(signature.claim(fresh,8,0,()->true));
        assertTrue(signature.claim(fresh,8,1,()->true));
        assertTrue(signature.claim(fresh.at(1),8,1,()->true));
        PlaybackQueue.Snapshot playing=new PlaybackQueue.Snapshot(fresh.token,fresh.songs,1,fresh.upNext,true);
        assertTrue(signature.claim(playing,8,1,()->true));
        assertTrue(signature.claim(playing.appendTail(new JSONObject().put("id",4)),8,1,()->true));
    }
    @Test public void peekDoesNotConsumeOrMutateModes() throws Exception {
        PlaybackQueue.Snapshot queue=PlaybackQueue.create(new JSONArray("[{\"id\":1},{\"id\":2},{\"id\":3}]"),0);
        String original=queue.encode();
        for (int mode=0;mode<3;mode++) for (boolean automatic:new boolean[]{true,false}) for(int random=0;random<2;random++)
            assertEquals(queue.next(mode,automatic,random).current().getLong("id"),queue.peekNext(mode,automatic,random).getLong("id"));
        assertEquals(original,queue.encode());
        queue=queue.appendNext(new JSONObject().put("id",4));
        assertEquals(4,queue.peekNext(1,true,0).getLong("id"));assertEquals(1,queue.upNext.length());
        assertFalse(NextTrackPrefetch.deterministic(2,3,0,false));
        assertFalse(NextTrackPrefetch.deterministic(1,3,0,false));
        assertTrue(NextTrackPrefetch.deterministic(2,3,1,false));
    }
    @Test public void pendingPeekReadsOnlyTheHeadAndReturnsAnIndependentCopy() throws Exception {
        class Rows extends JSONArray {
            int reads;
            @Override public JSONObject getJSONObject(int index) throws JSONException {
                reads++;
                return super.getJSONObject(index);
            }
        }
        Rows songs=new Rows(), pending=new Rows();
        songs.put(new JSONObject().put("id",1));
        pending.put(new JSONObject().put("id",2).put("album",new JSONObject().put("name","original")));
        pending.put(new JSONObject().put("id",3));
        PlaybackQueue.Snapshot queue=new PlaybackQueue.Snapshot("queue",songs,0,pending);
        JSONObject head=queue.peekNext(2,true,1);
        assertEquals(0,songs.reads);
        assertEquals(1,pending.reads);
        assertEquals(2,head.getInt("id"));
        head.getJSONObject("album").put("name","edited");
        assertEquals("original",pending.getJSONObject(0).getJSONObject("album").getString("name"));
        assertEquals(2,pending.length());
    }
    @Test public void pendingPeekMatchesNextWithAnEmptyMainQueueInEveryMode() throws Exception {
        PlaybackQueue.Snapshot empty=new PlaybackQueue.Snapshot("empty",new JSONArray(),-1);
        assertNull(empty.peekNext(0,true,0));
        PlaybackQueue.Snapshot queue=empty.appendNext(new JSONObject().put("id",4)).appendNext(new JSONObject().put("id",5));
        String original=queue.encode();
        for (int mode=0;mode<3;mode++) for (boolean automatic:new boolean[]{true,false})
            assertEquals(queue.next(mode,automatic,1).current().toString(),queue.peekNext(mode,automatic,1).toString());
        assertEquals(original,queue.encode());
    }
    @Test public void ttlIdentityRevisionAndSingleConsumption() throws Exception {
        NextTrackPrefetch p=new NextTrackPrefetch();JSONObject location=new JSONObject().put("url","https://example.test/audio");
        int revision=p.revision();p.put(revision,"a","queue",location,100);
        assertSame(location,p.take("a","queue",101));assertNull(p.take("a","queue",102));
        p.put(p.revision(),"a","queue",location,100);assertNull(p.take("a","queue",100+NextTrackPrefetch.TTL_MS+1));
        p.put(p.revision(),"a","queue",location,100);assertNull(p.take("b","queue",100));
        p.put(p.revision(),"a","queue",location,100);assertNull(p.take("a","other",100));
        int old=p.revision();p.invalidate();p.put(old,"a","queue",location,100);assertNull(p.take("a","queue",101));
    }
}
