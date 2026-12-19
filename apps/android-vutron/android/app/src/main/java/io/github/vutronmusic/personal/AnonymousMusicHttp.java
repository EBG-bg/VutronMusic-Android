package io.github.vutronmusic.personal;

import java.util.concurrent.TimeUnit;
import okhttp3.Call;
import okhttp3.CookieJar;
import okhttp3.OkHttpClient;
import okhttp3.Request;

/** The system URLConnection cookie handler is shared with Capacitor's WebView. */
final class AnonymousMusicHttp {
    static final int TIMEOUT_MS = 3_000;
    private static final OkHttpClient CLIENT = new OkHttpClient.Builder()
            .cookieJar(CookieJar.NO_COOKIES)
            .followRedirects(false).followSslRedirects(false).retryOnConnectionFailure(false)
            .callTimeout(TIMEOUT_MS, TimeUnit.MILLISECONDS)
            .connectTimeout(TIMEOUT_MS, TimeUnit.MILLISECONDS)
            .readTimeout(TIMEOUT_MS, TimeUnit.MILLISECONDS).build();

    private AnonymousMusicHttp() { }

    static Call probe() {
        return CLIENT.newCall(new Request.Builder().url("https://music.163.com/").head().build());
    }

    static Call suggestions(String keywords) {
        okhttp3.HttpUrl url = new okhttp3.HttpUrl.Builder().scheme("https").host("music.163.com")
                .addPathSegments("api/search/suggest/keyword")
                .addQueryParameter("s", keywords).addQueryParameter("limit", "6").build();
        return CLIENT.newCall(new Request.Builder().url(url).get().build());
    }
}
