# Vutron Music - Mobile: Third-party notices

Scope: current Android source and its runtime dependencies. Inventory reviewed **2026-11-06**. Maintained by **EBG-bg and contributors**.

The original [LICENSE](LICENSE) is preserved verbatim. Individual third-party components retain their own licenses; the application is **not a statement that every bundled component is MIT**. Full retained texts are in [legal/licenses](legal/licenses) and [legal/THIRD_PARTY_LICENSES.txt](legal/THIRD_PARTY_LICENSES.txt). The machine-readable inventory is [legal/third-party-inventory.json](legal/third-party-inventory.json).

| Component actually used or retained | Version/source | License and notice location |
| --- | --- | --- |
| VutronMusic / Vutron scaffold, shared original UI and assets | stark81/VutronMusic; jooy2/Vutron | Original MIT notice, `LICENSE`, `legal/licenses/Vutron-MIT.txt`; upstream attribution retained |
| YesPlayMusic design/code attribution referenced by upstream | qier222/YesPlayMusic | MIT, `legal/licenses/YesPlayMusic-MIT.txt`; included conservatively, without asserting every upstream UI asset's origin |
| Lucide Vue icons | 1.91.0 | ISC and MIT, `legal/licenses/frontend/Lucide-LICENSE.txt` |
| Vue and used `@vue/runtime-core`, `runtime-dom`, `reactivity`, `shared` | 3.5.44 resolved in mobile lock | MIT, `legal/licenses/frontend/` |
| Pinia | 2.3.1 | MIT, `legal/licenses/frontend/pinia-2.3.1/` |
| vue-demi / Vue Devtools API transitive code | 0.14.10 / 6.6.4 | MIT, component copyright notices retained in `legal/licenses/frontend/` |
| Capacitor core and Android | 7.6.9 | MIT, Drifty Co., `legal/licenses/frontend/` |
| Capacitor App plugin | 7.1.2 | MIT, Ionic, `legal/licenses/frontend/` |
| ZXing Core (QR code generation) | 3.5.3 | Apache-2.0, `legal/licenses/ZXing-*`; repository notice may describe modules not present in the APK |
| OkHttp and Okio (anonymous suggestions and connectivity checks) | OkHttp 4.12.0, Okio 3.6.0 | Apache-2.0, Square, Inc. OkHttp's [Public Suffix List](https://publicsuffix.org/list/public_suffix_list.dat) data is covered by MPL-2.0. See `legal/licenses/MPL-2.0.txt` and the retained OkHttp notice in `legal/licenses/maven/`. |
| Java Native Access, including native dispatch | 5.17.0 | Apache-2.0 option of `Apache-2.0 OR LGPL-2.1-or-later`; `legal/licenses/native-runtime/JNA-*` |
| Java API / NIO backports | desugar_jdk_libs_nio 2.1.5 | GPL v2 with the Classpath Exception and retained per-file terms; `legal/licenses/java-compat/`; source and build materials in `vendor/java-compat/` |
| AndroidX / Kotlin standard library / coroutines / Cordova / small Android transitives | Exact resolved coordinates in `legal/gradle-runtime-dependencies.txt` | Apache-2.0; retained artifact notices under `legal/licenses/maven/`, plus Kotlin/Cordova notice files |
| Nodejs-Mobile `libnode.so` | Node 18.20.4; official Nodejs-Mobile Android release | Node's MIT notice **and embedded third-party notices**, `legal/licenses/native-runtime/Nodejs-Mobile-LICENSE.txt` |
| Android NDK `libc++_shared.so` | r24, ARM64 in the mobile APK | LLVM/Apache-2.0 with LLVM exceptions and included subcomponent terms; full NDK and libc++abi notices retained under `legal/licenses/native-runtime/` |
| Native NetEase protocol adaptation and embedded plugin API | `@neteasecloudmusicapienhanced/api` 4.36.1; direct API-module execution, without starting its HTTP server | MIT; original reference notice `legal/licenses/netease-api-4.36.1-MIT.txt` and shipped-package license `legal/licenses/embedded-node/_neteasecloudmusicapienhanced_api-4.36.1/` |
| Bundled Kugou connection | KuGouMusicApi 1.6.3, commit `443d4a416dd344ccf7b022b9fb932e324afc77b4`; API modules are called directly, without starting its HTTP server | MIT; `legal/licenses/embedded-node/kugoumusicapi-1.6.3/`; locked source in `packages/plugin-runtime-deps/package-lock.json` |
| Optional community word-timed lyrics | AMLL TTML DataBase, `amll-dev/amll-ttml-db`; fetched by exact NetEase song ID only when official word timing is unavailable, not bundled as a lyric collection | Repository data published under CC0 1.0 Universal; `legal/licenses/AMLL-TTML-DB-CC0-1.0.txt`. Contributions by the database's lyric authors; original lyric/service rights remain with their respective holders. |
| Shared plugin result contracts and upstream plugin source | Original VutronMusic schemas and seven plugin files; Android runtime Zod 4.6.6 (upstream lock: 4.3.6) | MIT; `packages/plugin-api/LICENSE`, original attribution and `legal/licenses/embedded-node/zod-4.6.6/` |
| Build-time Unicode regular-expression compatibility | `regexpu-core` 6.5.4 and its locked generator/property-data dependencies; tools are not installed in the APK | Original MIT/BSD notices retained in `legal/licenses/build-tools/` for the generated runtime expressions |
| Embedded alternative-source matcher | `@unblockneteasemusic/server` 0.28.0 | **LGPL-3.0-only**, `vendor/android-runtime/src/main/assets/sources-runtime/node_modules/@unblockneteasemusic/server/COPYING*`; corresponding application and library source are public |
| Matcher and plugin API production JavaScript dependencies | Exact pinned graph in `packages/plugin-runtime-deps/package-lock.json` and runtime `dependency-lock.json`, including nested versions | Individual MIT / ISC / BSD / Apache and other retained terms in `legal/licenses/embedded-node/`, source headers and the shipped package directories |

The APK contains the Android adapter, generated mobile web bundle, ARM64 native runtime, embedded matcher and music-plugin host. Desktop-only Electron, better-sqlite3, Fastify, desktop audio packages and development tools are not represented as mobile runtime dependencies merely because the upstream repository references them. Test fixtures, examples, documentation, declaration files and unrelated Windows binaries are excluded from the embedded API distribution. Exact APK contents and the resolved dependency graph take precedence over this summary. Android's system WebView and framework are supplied by the device rather than bundled as a new WebView engine.

## Preserved upstream wording

The upstream README says personal study/research and no commercial or unlawful use, while the separately supplied `LICENSE` is the MIT text, which includes commercial redistribution rights. These statements are not identical. The original MIT text is unchanged and the upstream README is retained as `README.upstream.md` and in upstream/archived Git history; this adaptation does not silently rewrite MIT, pretend the README language is part of standard MIT, or claim that a conversational permission resolves every asset/service right. See [legal/REDISTRIBUTION.md](legal/REDISTRIBUTION.md).

## Distribution contents

Recipients of the public APK must also receive the full notices. The build includes `legal/` under APK assets alongside `LICENSE`, `NOTICE` and this file. Existing runtime license files remain in `assets/sources-runtime/` and individual matcher package paths. The public source and matching release tag provide the build/adaptation materials described in [legal/REDISTRIBUTION.md](legal/REDISTRIBUTION.md). Account sessions, exported music and device diagnostics are not release assets.
