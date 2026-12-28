package io.github.vutronmusic.personal;

import org.json.JSONException;
import org.json.JSONObject;
import java.util.BitSet;
import java.util.Base64;

/** Native playback owns expiry/counting; the WebView only presents snapshots. */
final class PlaybackSleepPlan {
    static final long MAX_DURATION = 24L * 60 * 60 * 1000;
    final String mode, trackKey, afterDeadline, queueToken;
    final long deadline, fadeWindowMs;
    final int remainingTracks, fadeSeconds;
    private final BitSet shufflePending;
    private final int roundSize;

    private PlaybackSleepPlan(String mode, long deadline, int tracks, int fadeSeconds, long fadeWindowMs, String trackKey) {
        this(mode, deadline, tracks, fadeSeconds, fadeWindowMs, trackKey, "pause", "");
    }
    private PlaybackSleepPlan(String mode, long deadline, int tracks, int fadeSeconds, long fadeWindowMs,
                              String trackKey, String afterDeadline, String queueToken) {
        this(mode, deadline, tracks, fadeSeconds, fadeWindowMs, trackKey, afterDeadline, queueToken, null, 0);
    }
    private PlaybackSleepPlan(String mode, long deadline, int tracks, int fadeSeconds, long fadeWindowMs,
                              String trackKey, String afterDeadline, String queueToken, BitSet pending, int roundSize) {
        this.shufflePending = pending;
        this.roundSize = roundSize;
        this.afterDeadline = afterDeadline;
        this.queueToken = queueToken;
        this.mode=mode;this.deadline=deadline;this.remainingTracks=tracks;this.fadeSeconds=fadeSeconds;
        this.fadeWindowMs=fadeWindowMs;this.trackKey=trackKey;
    }
    static PlaybackSleepPlan none() { return new PlaybackSleepPlan("duration",0,0,0,0,""); }
    static PlaybackSleepPlan create(String mode,long durationMs,int tracks,int fadeSeconds,long now,String trackKey,boolean abEnabled) {
        if (!"duration".equals(mode)&&!"track".equals(mode)&&!"count".equals(mode)) throw new IllegalArgumentException("睡眠定时模式无效");
        if (fadeSeconds!=0&&fadeSeconds!=5&&fadeSeconds!=15&&fadeSeconds!=30) throw new IllegalArgumentException("淡出时间无效");
        if (!"duration".equals(mode) && abEnabled) throw new IllegalArgumentException("请先关闭 A/B 循环，再设置按歌曲结束的睡眠定时");
        if ("duration".equals(mode)) {
            if (durationMs<1000||durationMs>MAX_DURATION) throw new IllegalArgumentException("睡眠定时应为1秒至24小时");
            return new PlaybackSleepPlan(mode,now+durationMs,0,fadeSeconds,Math.min(durationMs,fadeSeconds*1000L),"");
        }
        if (trackKey==null||trackKey.isEmpty()) throw new IllegalArgumentException("请先播放歌曲");
        if ("count".equals(mode)&&(tracks<1||tracks>100)) throw new IllegalArgumentException("歌曲数量应为1至100首");
        return new PlaybackSleepPlan(mode,0,"track".equals(mode)?1:tracks,fadeSeconds,fadeSeconds*1000L,"track".equals(mode)?trackKey:"");
    }
    PlaybackSleepPlan withEnding(String ending, boolean abEnabled) {
        if (!"duration".equals(mode) || "pause".equals(ending)) return this;
        if (!"track".equals(ending) && !"playlist".equals(ending)) throw new IllegalArgumentException("暂停方式无效");
        if (abEnabled) throw new IllegalArgumentException("请先关闭 A/B 循环");
        return new PlaybackSleepPlan(mode, deadline, 0, fadeSeconds, 0, "", ending, "");
    }

    boolean waiting() { return byTrack() && !"pause".equals(afterDeadline); }
    boolean waitQueue() { return waiting() && "playlist".equals(afterDeadline); }
    boolean blocksLoop() { return byTrack() || !"pause".equals(afterDeadline); }

    PlaybackSleepPlan onDeadline(String current, PlaybackQueue.Snapshot queue, int playbackMode) {
        if ("pause".equals(afterDeadline) || current.isEmpty()) return none();
        if ("track".equals(afterDeadline) || queue == null || queue.count() == 0)
            return new PlaybackSleepPlan("track", 0, 1, fadeSeconds, fadeSeconds * 1000L, current, "track", "");
        PlaybackSleepPlan waiting = new PlaybackSleepPlan("count", 0, 1, fadeSeconds, fadeSeconds * 1000L,
                "", "playlist", queue.token);
        return waiting.atQueue(queue, playbackMode);
    }

    PlaybackSleepPlan atQueue(PlaybackQueue.Snapshot queue, int playbackMode) {
        if (!waitQueue()) return this;
        if (queue == null || !queueToken.equals(queue.token) || queue.count() == 0) return none();
        BitSet pending = null;
        int left = queue.count() - queue.index;
        if (playbackMode == 2) {
            pending = shufflePending == null ? new BitSet() : (BitSet) shufflePending.clone();
            if (shufflePending == null) {
                // Switching from ordered playback shuffles only the unfinished suffix.
                pending.set(roundSize == 0 ? 0 : queue.index, queue.count());
            } else if (queue.count() > roundSize) {
                // An insert is consumed immediately after the previous song, moving later indices.
                if (queue.insertedPlaying && queue.count() == roundSize + 1) {
                    for (int i = roundSize; i > queue.index; i--) pending.set(i, pending.get(i - 1));
                } else pending.set(roundSize, queue.count());
            }
            if (pending.length() > queue.count()) pending.clear(queue.count(), pending.length());
            pending.clear(queue.index);
            left = 1 + pending.cardinality();
        }
        left += queue.upNext.length();
        if (left == remainingTracks && queue.count() == roundSize && java.util.Objects.equals(pending, shufflePending)) return this;
        return new PlaybackSleepPlan(mode, 0, left, fadeSeconds, fadeWindowMs, "", afterDeadline, queueToken, pending, queue.count());
    }

    PlaybackSleepPlan afterRemoval(int index) {
        if (!waitQueue() || shufflePending == null || index < 0 || index >= roundSize) return this;
        BitSet pending = (BitSet) shufflePending.clone();
        for (int i = index; i < roundSize; i++) pending.set(i, pending.get(i + 1));
        return new PlaybackSleepPlan(mode, 0, remainingTracks, fadeSeconds, fadeWindowMs, "", afterDeadline, queueToken,
                pending, roundSize - 1);
    }

    boolean stopBeforeWrap(PlaybackQueue.Snapshot queue, boolean canLoadPage) {
        return waitQueue() && finalTrack() && queue != null && queueToken.equals(queue.token)
                && queue.upNext.length() == 0 && (queue.continuation == null || !canLoadPage);
    }

    int shuffleNext(int choice) {
        if (shufflePending == null || shufflePending.isEmpty()) return -1;
        int skip = Math.floorMod(choice, shufflePending.cardinality());
        int index = shufflePending.nextSetBit(0);
        while (skip-- > 0) index = shufflePending.nextSetBit(index + 1);
        return index;
    }

    PlaybackSleepPlan extend(int added) {
        if (!waitQueue() || added <= 0) return this;
        BitSet pending = shufflePending == null ? null : (BitSet) shufflePending.clone();
        if (pending != null) pending.set(roundSize, roundSize + added);
        return new PlaybackSleepPlan(mode, 0, remainingTracks + added, fadeSeconds, fadeWindowMs, "", afterDeadline, queueToken,
                pending, roundSize + added);
    }

    static PlaybackSleepPlan read(JSONObject data,long legacyDeadline) {
        if (data==null) return legacyDeadline>0?new PlaybackSleepPlan("duration",legacyDeadline,0,0,0,""):none();
        String mode=data.optString("mode","duration");
        String ending = data.optString("afterDeadline", "pause");
        if (!"track".equals(ending) && !"playlist".equals(ending)) ending = "pause";
        int fade=data.optInt("fadeSeconds");
        if (fade!=0&&fade!=5&&fade!=15&&fade!=30) fade=0;
        if ("duration".equals(mode)) {
            long deadline=data.optLong("deadlineMs");
            return deadline>0?new PlaybackSleepPlan(mode,deadline,0,fade,Math.max(0,Math.min(fade*1000L,data.optLong("fadeWindowMs",fade*1000L))),"").withEnding(ending, false):none();
        }
        int tracks=data.optInt("remainingTracks");String key=data.optString("trackKey","");
        if ("playlist".equals(ending) && "count".equals(mode) && tracks > 0 && !data.optString("queueToken").isEmpty()) {
            int size = data.optInt("roundSize", 0);
            if (size < 0 || size > 1000000) return none();
            BitSet pending = null;
            if (data.has("shufflePending")) {
                try { pending = BitSet.valueOf(Base64.getDecoder().decode(data.optString("shufflePending"))); }
                catch (IllegalArgumentException invalid) { return none(); }
                if (pending.length() > size) return none();
            }
            return new PlaybackSleepPlan(mode,0,tracks,fade,fade*1000L,"",ending,data.optString("queueToken"),pending,size);
        }
        if ("track".equals(ending) && "track".equals(mode) && tracks == 1 && !key.isEmpty())
            return new PlaybackSleepPlan(mode,0,1,fade,fade*1000L,key,ending,"");
        if (("track".equals(mode)||"count".equals(mode))&&tracks>0&&tracks<=100&&(!"track".equals(mode)||!key.isEmpty()))
            return new PlaybackSleepPlan(mode,0,tracks,fade,fade*1000L,key);
        return none();
    }
    boolean active() { return "duration".equals(mode)?deadline>0:remainingTracks>0; }
    boolean byTrack() { return active()&&!"duration".equals(mode); }
    boolean expires(long now) { return active()&&"duration".equals(mode)&&now>=deadline; }
    long remainingMs(long now) { return "duration".equals(mode)?Math.max(0,deadline-now):0; }
    boolean finalTrack() { return byTrack()&&remainingTracks==1; }
    boolean needsTrackPosition() { return fadeSeconds > 0 && finalTrack(); }
    boolean needsWallClock() { return active() && "duration".equals(mode); }
    PlaybackSleepPlan completed() {
        return !byTrack()?this:remainingTracks<=1?none():new PlaybackSleepPlan(mode,0,remainingTracks-1,fadeSeconds,fadeWindowMs,trackKey,afterDeadline,queueToken,shufflePending,roundSize);
    }
    PlaybackSleepPlan onTrack(String key) { return "track".equals(mode)&&active()&&!trackKey.equals(key)?none():this; }
    float gain(long now,long trackRemainingMs,long trackFadeWindowMs) {
        if (!active()||fadeSeconds<=0 || !byTrack() && !"pause".equals(afterDeadline)) return 1f;
        long remaining="duration".equals(mode)?remainingMs(now):finalTrack()?trackRemainingMs:Long.MAX_VALUE;
        long window="duration".equals(mode)?fadeWindowMs:trackFadeWindowMs;
        return window<=0?1f:(float)Math.max(0,Math.min(1,(double)remaining/window));
    }
    JSONObject json(long now) {
        try {return new JSONObject().put("active",active()).put("mode",mode).put("deadlineMs",deadline)
                .put("remainingMs",remainingMs(now)).put("remainingTracks",remainingTracks).put("fadeSeconds",fadeSeconds)
                .put("fadeWindowMs",fadeWindowMs).put("trackKey",trackKey)
                .put("roundSize",roundSize)
                .put("shufflePending",shufflePending == null ? null : Base64.getEncoder().encodeToString(shufflePending.toByteArray()))
                .put("afterDeadline", afterDeadline).put("queueToken",queueToken).put("waiting",waiting());}
        catch(JSONException impossible){throw new IllegalStateException(impossible);}
    }
}
