# 할 일

남은 일의 상태는 이 문서가 소유한다.

- 할 일은 `- [ ] **제목.** 설명` 한 줄로 두고, 등록한 날짜를 설명 앞에 적는다.
- 진행은 그 줄 아래에 날짜와 함께 덧붙인다.
- 끝나면 `- [x]`로 바꾸고, 그 줄 아래에 날짜와 확인한 범위를 적는다.

## 열린 일

- [ ] **다른 출처 이미지의 픽셀을 읽을 수 없을 때의 처리 정하기.** 2026-12-03 등록. 0.2.0의 `images: 'copy'`는 페이지가 픽셀을 읽을 수 없는 이미지의 주소를 그대로 저장한다(`src/images.ts`의 `encode`가 `null`을 반환). 그런 이미지는 저장 화면을 그릴 때 원본을 다시 요청하고 해독하므로, 0.1.0에서 본 비용과 문제가 그대로 남는다.
  - 경우:
    - (1) 서버는 CORS를 허락하지만 `<img>`에 `crossorigin`이 없다. Tauri 2의 `asset://` 이미지가 여기에 해당한다. 자산 프로토콜이 `Access-Control-Allow-Origin`을 보내지만, 페이지(`tauri://localhost`)와 출처가 달라 속성 없이는 읽을 수 없다.
    - (2) 서버가 CORS를 허락하지 않는다. 페이지가 픽셀을 읽을 방법이 없다.
  - 근거: Tauri 2 갤러리 앱(macOS WKWebView) 측정에서 `crossorigin`이 없을 때 화면 안 썸네일 25장이 모두 주소로 남았고, `crossorigin="anonymous"`를 붙이자 모두 사본이 되어 조작 가능 시각이 lastframe 없을 때와 같아졌다(`bench/decode-repro/README.md`의 2026-12-03 절).
  - 후보(정하지 않음):
    - 문서: README의 이미지 절에 Tauri 예시를 더해, (1)은 앱이 `crossorigin="anonymous"`를 붙여 풀도록 안내한다.
    - (1)을 lastframe이 풀기: 캡처할 때 CORS 모드로 원본을 다시 받아 사본을 만든다. 원본을 한 번 더 받는 비용과 브라우저 캐시를 다시 쓸 수 있는지 따져야 한다.
    - (2)의 처리: 지금처럼 주소를 남기기, 빈 자리표시로 바꾸기, 옵션으로 고르게 하기. 자리표시는 원본 요청과 앱이 접근을 열기 전 요청해 생기는 깨진 이미지를 피하지만, 저장 화면에서 그 이미지가 빠진다.
  - 2026-12-04 조사: 실제 웹앱에서 다른 출처 이미지와 CORS 허락이 얼마나 흔한지.
    - 다른 도메인 이미지는 다수다. Web Almanac 2024 Media 장(Figure 5.36)에서 페이지와 다른 도메인에서 온 이미지가 모바일과 데스크톱 모두 62%다(2022년 55%, 53%).
    - 주요 이미지 CDN은 대부분 CORS를 허락한다. `Origin: https://example.com`으로 직접 요청했을 때 Cloudinary, imgix, Unsplash, Shopify, Contentful, Wikimedia, GitHub 아바타, Gravatar, `lh3.googleusercontent.com`, YouTube 썸네일, jsDelivr, Vercel Blob이 `Access-Control-Allow-Origin: *`를, `pbs.twimg.com`이 요청 출처를 그대로 돌려줬다. Cloudinary는 `Origin: tauri://localhost`에도 `*`를 돌려줬다. 그래서 흔한 경우는 (1)이다.
    - (2)는 직접 설정하는 저장소와 출처 목록을 쓰는 서비스에서 생긴다. S3 버킷은 CORS 규칙이 없으면 헤더를 보내지 않는다(공식 문서로는 확인하지 못함). `cdn.sanity.io`는 출처 없는 요청에 200, `Origin: https://example.com`에 403, `Origin: https://www.sanity.io`에 그 출처와 `Vary: origin`을 돌려줬다. 이런 서비스에서는 앱이 `crossorigin`을 붙이면 허락 목록에 없는 출처의 이미지가 아예 깨지고, lastframe이 CORS 모드로 다시 받아도 실패한다.
  - 2026-12-04 해결 방법 조사(근거는 중앙 wiki `concepts/cross-origin-image-pixel-access.md`와 그 raw):
    - DOM 캡처 라이브러리(html2canvas, html-to-image, modern-screenshot, snapdom, rrweb)는 모두 원본을 다시 받고 비동기로 기다린다. 실패하면 대부분 자리표시를 넣고, 주소를 남기는 것은 rrweb뿐이다. rrweb는 화면의 `<img>`에 `crossOrigin`을 설정해 다시 로드하는데, HTML 명세상 그 요청이 실패하면 화면의 이미지가 깨질 수 있다.
    - 다시 받으면 세 엔진 모두 메모리 이미지 캐시를 CORS 모드로 구분해 원본을 한 번 더 해독한다. 네트워크는 Chromium이 HTTP 캐시를 재사용하고 Firefox는 캐시 키가 달라 새로 받을 수 있다. 서버가 CORS 요청에만 ACAO를 보내고 `Vary: Origin`이 없으면 Chrome에서 실패하지만, 위 CDN 14곳과 Tauri 자산 프로토콜은 ACAO를 항상 보낸다.
    - `pagehide`에서 시작한 비동기 작업은 끝난다는 보장이 없으므로, 다시 받기는 유휴 캡처 때 끝내 `copies` 캐시에 넣어야 한다.
    - 권고(정하지 않음): (1)은 화면의 `<img>`와 별도로 CORS 요청을 보내 사본을 만들고, 실패는 URL별로 기억해 주소를 남긴다. (2)는 지금처럼 주소를 남긴다. README에 `crossorigin`을 안내한다면 ACAO를 항상 보내는 출처라는 조건을 적는다. Sanity처럼 허락 목록으로 동작하는 출처에서는 이 속성이 표시를 깨뜨린다.
  - 2026-12-04 다시 받기 비용 측정(`bench/refetch-cost/README.md`, 4000x3000 사진 25장을 200x150 크기로 복사):
    - 다시 받기는 세 환경에서 모두 25장 전부 사본을 만들었고, 총 시간은 Chrome 1.9초, Safari 2.4초, 갤러리(WKWebView, `asset://`) 2.6초였다. 지금 방식(앱이 `crossorigin`을 붙이고 화면의 이미지에서 바로 그리기)은 Safari 64ms, 갤러리 40ms다.
    - 메인 스레드: `new Image()`로 다시 받으면 일이 짧게 나뉘어 Chrome은 긴 작업이 0, Safari는 최악 지연 중앙값 38ms였다. 갤러리는 실행마다 50ms 넘는 지연이 한두 번, 프레임 간격 최대 약 0.2초였다. `fetch`와 `createImageBitmap`은 Chrome에서 가장 가볍지만 Safari에서는 이미지마다 65~85ms씩 막았고, 갤러리는 CSP `connect-src`에 `asset:`이 없어 `fetch`가 실패한다.
    - 네트워크: 캐시 헤더가 없으면(Tauri 자산과 같은 조건) Chrome과 Safari 모두 25장을 다시 내려받았고, `max-age`가 있으면 둘 다 HTTP 캐시에서 받았다.
    - 따로 나온 것: Chrome에서 지금 방식은 25장을 한 동기 루프로 그려 약 1초짜리 긴 작업 하나가 됐다(장당 37ms). Safari와 갤러리에서는 생기지 않았다.
  - 확인하지 않은 것: 다시 받기가 실제 사용 중(스크롤, 클릭)에 체감되는지, 크기가 다른 사진과 더 많은 이미지에서의 비용, 다른 출처 이미지 응답 가운데 CORS 헤더가 있는 비율과 `<img>`에 `crossorigin`이 붙은 비율의 웹 전체 통계(Web Almanac 2022, 2024, 2025의 Media, Third Parties, Security 장에 없음. HTTP Archive BigQuery로 구할 수 있다). Cloudflare Images와 Supabase Storage의 기본 CORS(시험 주소가 실패함).
- [ ] **Chrome에서 이미지 사본을 만드는 캡처가 메인 스레드를 오래 막는 문제.** 2026-12-04 등록. `copyImages`(`src/images.ts`)는 화면 안 이미지를 한 동기 루프로 그린다. `bench/refetch-cost`에서 4000x3000 사진 25장을 200x150으로 복사하자 Chrome 158에서 장당 37ms, 약 1초짜리 긴 작업 하나가 됐다. Safari 27.2(64ms)와 갤러리 WKWebView(40ms)에서는 생기지 않았다. 사본은 `WeakMap`에 남아 같은 이미지는 다시 그리지 않지만, 준비 직후 유휴 캡처에서 한 번은 생긴다.
  - 확인하지 않은 것: 원본이 작은 일반 웹앱에서의 크기, 실제 Chrome 앱에서 이 캡처가 사용자 입력과 겹치는지.
