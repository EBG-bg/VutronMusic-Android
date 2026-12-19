package io.github.vutronmusic.personal;
import java.util.function.BooleanSupplier;
import org.json.JSONObject;

/** One short-lived, single-consumption result. No signed URL or header is persisted. */
final class NextTrackPrefetch {
    static final long TTL_MS = 45000;
    /** Cheap queue state guard, before cloning the candidate JSON or calculating its identity. */
    static final class QueueSignature {
        private String token;
        private int generation,mode,count,pending,index;
        private boolean inserted,claimed;
        boolean claim(PlaybackQueue.Snapshot queue, int generation, int mode, BooleanSupplier networkAllowed) {
            if (claimed && java.util.Objects.equals(token, queue.token) && this.generation == generation && this.mode == mode
                    && count == queue.count() && pending == queue.upNext.length() && index == queue.index
                    && inserted == queue.insertedPlaying) return false;
            // An offline tick must not consume this candidate. Wi-Fi can return before the track ends.
            if (!networkAllowed.getAsBoolean()) return false;
            token = queue.token;
            this.generation = generation;
            this.mode = mode;
            count = queue.count();
            pending = queue.upNext.length();
            index = queue.index;
            inserted = queue.insertedPlaying;
            claimed = true;
            return true;
        }
        void clear() { claimed=false;token=null; }
    }
    private String key="", queue="";
    private JSONObject location;
    private long created;
    private int revision;
    synchronized int invalidate() { revision++; location=null; key="";queue="";return revision; }
    synchronized int revision() { return revision; }
    synchronized void put(int expected,String trackKey,String queueToken,JSONObject result,long now) {
        if (expected!=revision || result==null) return;
        key=trackKey; queue=queueToken;location=result;created=now;
    }
    synchronized JSONObject take(String trackKey,String queueToken,long now) {
        JSONObject selected=location;
        boolean valid=location!=null && key.equals(trackKey) && queue.equals(queueToken) && now>=created && now-created<=TTL_MS;
        invalidate(); return valid?selected:null;
    }
    static String key(JSONObject song) { return song==null?"":song.optString("id")+"\n"+song.optString("neteaseId")+"\n"+LocalLibraryIds.uri(song)+PlaybackSegment.suffix(song); }
    /** Give the current decoder a head start and resolve within the next URL's lifetime. */
    static boolean inWindow(int position, long duration, float speed) {
        return position >= 1_500 && (duration <= 0 || duration - position <= 30_000 * speed);
    }
    static boolean deterministic(int mode, int count, int pending, boolean insertedPlaying) {
        return pending>0 || count>1 && mode==0 || count>1 && mode==1 && insertedPlaying;
    }
}
