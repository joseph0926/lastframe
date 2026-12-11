<p align="center">
  <img src="../assets/banner.webp" alt="lastframe" width="720" />
</p>

<p align="center">
  <b>자바스크립트가 도착하기 전에, 사용자가 마지막으로 본 화면을 먼저 그립니다.</b><br />
  클라이언트 렌더링 앱의 재방문을 즉시 보여 줍니다. SSR도 프레임워크 이전도 필요 없습니다.
</p>

<p align="center">
  <a href="https://joseph0926.github.io/lastframe/"><b>라이브 데모</b></a> (페이지를 새로고침해 보세요)
  &nbsp;|&nbsp; <a href="../README.md">English</a>
</p>

---

클라이언트 렌더링 앱은 번들을 내려받고 실행해 첫 화면을 그리기 전까지 쓸 만한 것을 보여 주지 못합니다. 휴대폰이나 느린 네트워크에서는 하루에 스무 번 여는 앱이라도 매번 몇 초씩 빈 화면을 봅니다.

Lastframe은 사용자가 페이지를 떠날 때의 모습을 기억해 두었다가, 다음 방문에서 번들이 도착하기도 전에 그 화면을 다시 그립니다. 앱이 준비되면 저장된 화면이 실제 UI로 자연스럽게 바뀝니다.

<p align="center">
  <img src="../assets/revisit.svg" alt="Lastframe이 없으면 번들이 로드될 때까지 빈 화면이고, 있으면 마지막 화면이 거의 즉시 나타납니다." width="760" />
</p>

- **프레임워크 독립 코어**: React는 `createRoot` 교체 한 줄, Vue, Svelte, Solid, 순수 DOM은 `ready()` 한 줄
- **작은 부트 경로**: gzip 약 4 KB의 독립 스크립트가 IndexedDB 레코드 하나를 읽어 그립니다
- **구조적으로 안전**: 저장된 화면은 앱 컨테이너 밖의 비활성 오버레이로만 그려지고 정제(sanitize)됩니다. 앱은 손대지 않은 요소에 렌더링하고, 저장된 화면은 클릭되지 않습니다
- **개인정보 보호 수단**: 저장 전에 내용을 스켈레톤으로 가리기(mask), 요소 제외, 사용자별 scope, 로그아웃 시 삭제
- **Vite 7, 8 플러그인**과 번들러에 무관한 빌드 헬퍼

## 설치

```bash
npm install lastframe
```

## 빠른 시작 (Vite + React)

**1. 다시 보여 줄 경로를 적습니다.** 경로를 적기 전에는 아무것도 저장하지 않습니다.

```ts
// vite.config.ts
import react from '@vitejs/plugin-react';
import { lastframe } from 'lastframe/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react(), lastframe({ routes: ['/', '/inbox', '/projects/:id'] })],
});
```

**2. import 하나를 바꿉니다.**

```tsx
// main.tsx
import { createRoot } from 'lastframe/react'; // 'react-dom/client' 대신

createRoot(document.getElementById('root')!).render(<App />);
```

다시 방문했을 때 저장된 화면이 여전히 유효하고 앱이 아직 로딩 중이면 Lastframe이 그 화면을 먼저 보여 줍니다.

### 실제 내용이 그려질 때까지 기다리기

첫 렌더가 로딩 상태라면, 첫 commit에서 저장 화면을 걷을 때 사용자는 이미 본 내용 뒤에 스피너를 다시 보게 됩니다. 데이터가 화면에 나올 때까지 저장 화면을 유지하세요.

```tsx
import { createRoot, useFrameReady } from 'lastframe/react';

createRoot(container, { waitForReady: true }).render(<App />);

function Inbox() {
  const { data } = useQuery(inboxQuery);
  useFrameReady(data !== undefined);
  // ...
}
```

ready 조건은 "서버가 응답했다"가 아니라 "로컬이나 캐시 데이터가 그려졌다"여야 합니다. `ready`가 오지 않아도 정책의 `timeout`(기본 10초)이 지나면 저장 화면을 걷습니다.

### 다른 프레임워크

코어는 요소에 렌더링하는 어떤 앱에서도 동작합니다. UI가 화면에 나온 뒤 `ready()`를 호출하세요.

```ts
import { ready } from 'lastframe';

createApp(App).mount('#root'); // Vue
ready();
```

앱이 `#root`에 렌더링하지 않는다면 플러그인 옵션의 `root`를 바꾸거나 `ready({ root: element })`로 요소를 넘기세요.

### 다른 번들러

`lastframe/build`가 정책에 맞는 부트 스크립트를 돌려줍니다. 번들보다 앞, `<head>` 맨 위의 일반 `<script>`에 넣으세요.

```ts
import { renderBootScript } from 'lastframe/build';

const code = await renderBootScript({ routes: ['/', '/inbox'] });
html = html.replace('<head>', () => `<head><script>${code}</script>`);
```

## 동작 방식

1. **캡처.** `ready()` 이후 앱 root, 그 root를 꾸미는 CSS, `<html>`과 `<body>`의 모습을 직렬화합니다. 페이지가 한가할 때 한 번, 숨겨지거나 닫힐 때마다 다시 저장합니다. 저장 위치는 IndexedDB이고 키는 경로입니다.
2. **페인트.** 다음 방문에서 부트 스크립트가 번들보다 먼저 실행되어 현재 경로의 화면을 읽고, 정제한 뒤 shadow root 안의 고정 오버레이로 그립니다. 앱 컨테이너는 건드리지 않습니다.
3. **핸드오프.** 앱은 그 아래에서 렌더링합니다. `ready()`는 실제 UI가 나타나는 같은 프레임에 오버레이를 걷고, 지원되는 브라우저에서는 View Transition으로 교차 페이드합니다. `:root`, `html`, `body` 선택자는 대역 요소를 가리키도록 다시 써서, 캡처한 CSS가 shadow root 안에서도 동작합니다.

## 옵션

모든 옵션은 Vite 플러그인(또는 `renderBootScript`)에 넘깁니다. 빌드 시점에 검증하므로 오타가 있으면 조용히 꺼지는 대신 빌드가 실패합니다.

| 옵션        | 기본값      | 설명                                                                                                         |
| ----------- | ----------- | ------------------------------------------------------------------------------------------------------------ |
| `routes`    | 필수        | 저장하고 복원할 경로. `:param`은 한 세그먼트, 끝의 `*`는 나머지 전체와 일치합니다. 정확한 경로가 우선합니다. |
| `mask`      | `false`     | `true`면 페이지 전체를 스켈레톤으로 저장하고, 선택자 목록이면 일치하는 요소만 가립니다.                      |
| `exclude`   | `[]`        | 모든 화면에서 제거할 선택자. 토스트, 열린 모달, 채팅 위젯 등.                                                |
| `version`   | 없음        | 다른 버전에서 저장한 화면은 버립니다. 배포 식별자를 넣으면 배포 뒤 옛 UI를 보여 주지 않습니다.               |
| `ttl`       | 7일         | 저장 화면의 최대 수명(밀리초).                                                                               |
| `timeout`   | 10 000      | `ready()`가 없어도 그린 뒤 이 시간이 지나면 저장 화면을 걷습니다(밀리초).                                    |
| `maxBytes`  | 1 MiB       | 이보다 큰 화면은 저장하지 않습니다. 이미지 사본은 화면의 나머지가 남긴 공간만 씁니다.                        |
| `maxFrames` | 50          | 가장 최근 화면만 이 개수만큼 남깁니다.                                                                       |
| `styles`    | `true`      | CSS를 함께 저장합니다. 스타일시트에 사용자 데이터가 들어갈 수 있다면 끄세요.                                 |
| `images`    | `'copy'`    | `'copy'`면 읽을 수 있는 이미지를 작은 사본으로, `'url'`이면 주소만 저장합니다. [이미지](#이미지)를 보세요.   |
| `root`      | `'#root'`   | 앱이 렌더링하는 요소.                                                                                        |
| `inline`    | `false`     | Vite 전용. 해시 파일 대신 HTML에 인라인합니다. CSP hash나 `nonce`가 필요합니다.                              |
| `nonce`     | 없음        | Vite 전용. script 태그의 CSP nonce.                                                                          |
| `debug`     | 개발 서버만 | Vite 전용. 콘솔에 `[lastframe]` 로그를 남깁니다.                                                             |

### 주소에 드러나지 않는 화면

저장 화면의 키는 주소의 경로입니다. 주소가 하나뿐인 데스크톱 앱처럼 주소를 바꾸지 않고 화면을 바꾸는 앱에서는 한 화면에서 저장한 것이 다른 화면 위에 그려질 수 있습니다. `window.__LASTFRAME_ROUTE__`로 지금 어떤 화면인지 알려 주세요.

```ts
// 이 앱은 늘 전체 보관함에서 시작하므로 그 화면만 저장합니다.
window.__LASTFRAME_ROUTE__ = () => (place === 'library' && query === '' ? '/' : null);
```

- 값은 `/`로 시작하는 경로이거나 그런 경로를 돌려주는 함수입니다. 저장할 때와 그릴 때 모두 주소의 경로를 대신하고, 다른 경로처럼 `routes`와 맞춰 봅니다. 함수는 그때마다 호출합니다.
- `null`은 지금 화면을 저장하지도 보여 주지도 않는다는 뜻이고, 이미 저장된 화면은 그대로 남습니다. 그 밖의 답과 함수가 던진 예외도 똑같이 처리하고 개발 환경에서 경고를 남깁니다. 값이 설정돼 있으면 Lastframe은 주소의 경로로 되돌아가지 않습니다.
- 앱이 다음에 열릴 때의 모습을 보여 주는 동안에만 경로를 돌려주세요. 필터, 검색, 처음 위치를 벗어난 목록 스크롤처럼 다시 켜면 풀리는 상태가 모두 기본값일 때입니다.
- 부트 스크립트는 앱보다 먼저 실행됩니다. 그보다 앞선 스크립트가 넣어 둔 값만 볼 수 있고, 값이 없으면 주소의 경로로 찾습니다. 그래서 부트 스크립트보다 먼저 값을 넣지 않는다면 위 예시처럼 시작 화면의 이름을 주소의 경로로 주세요.
- 이 값을 쓰기 시작하는 배포에서 `version`을 바꾸세요. 그 전에 저장한 화면은 다른 화면일 수 있습니다.

### 이미지

`images: 'copy'`이면 화면에 있던 `<img>`를 표시된 크기의 작은 JPEG 사본(투명 픽셀이 있으면 PNG)으로 저장합니다. 사본은 이미 화면에 있던 이미지에서 그립니다. 저장 화면은 원래 `src`를 유지하므로 주소를 참조하는 CSS가 그대로 적용됩니다. 사본이 표시되면 원본을 다시 요청하지 않습니다. 사이트 정책이 사본을 차단하거나 브라우저가 사본을 읽지 못하면 Lastframe이 `<picture>`와 `srcset`을 포함한 원래 이미지 설정으로 한 번 다시 시도합니다.

- 화면에 보이는 이미지의 픽셀을 읽을 수 없으면 Lastframe은 원래 이미지 주소를 남기고 나머지 화면을 캡처합니다. 사본을 만들려고 이미지를 다시 요청하지 않습니다. 다음 방문에는 브라우저가 원래 주소를 사용하므로 앱이 아직 파일 접근을 허용하지 않았다면 이미지가 보이지 않을 수 있습니다. 캡처할 때 로드가 끝나지 않은 이미지도 원래 주소를 남깁니다.
- 사본은 화면의 나머지를 뺀 `maxBytes`의 남는 공간에 문서 순서대로 들어갑니다. 들어가지 못한 이미지는 주소를 저장합니다.
- 저장 화면은 스크롤 없이 페이지 맨 위부터 그립니다. 화면 밖에 놓인다고 판단할 수 있는 이미지는 두 모드 모두 같은 크기의 빈 자리표시로 저장해 요청하지 않습니다.

다른 출처의 이미지를 복사하려면 **이미지 서버가 앱의 출처에 읽기를 허용하고**(`Access-Control-Allow-Origin` 응답 헤더) 쿠키 같은 인증 정보 없이도 이미지를 받을 수 있을 때, 앱이 처음부터 `<img crossorigin="anonymous">`로 불러오세요. 예를 들어 Tauri 2 갤러리에서는 `asset://` 썸네일을 처음 표시할 때 이 속성을 붙이면 됩니다. 이 속성은 브라우저의 요청 방식을 바꾸므로 서버가 허용하지 않으면 앱 화면에서도 이미지가 보이지 않을 수 있습니다.

## 개인정보와 안전

저장 화면은 화면에 있던 내용의 사본입니다. 무엇을 복사해도 되는지 정하세요.

```tsx
<span data-lastframe-mask>{user.email}</span>      {/* 스켈레톤 블록으로 저장 */}
<Toast data-lastframe-exclude />                   {/* 저장하지 않음 */}
```

- **가리기**: `data-lastframe-mask`나 `mask` 옵션을 씁니다. 저장 전에 가리므로 실제 글자와 이미지는 IndexedDB에 닿지 않습니다. 비밀번호 입력값은 항상 저장하지 않습니다.
- **사용자 scope**: 공용 컴퓨터에서 이전 사용자의 화면이 보이지 않도록 합니다. 저장 화면은 그 화면을 캡처한 scope에서만 재생됩니다.

  ```ts
  import { clearFrames, setScope } from 'lastframe';

  setScope(hash(user.id)); // 로그인 뒤, 불투명한 값을 쓰세요
  // 로그아웃 시:
  setScope(null);
  await clearFrames();
  ```

  열려 있던 다른 탭도 이전 사용자의 화면을 저장하지 않습니다. 저장 화면이 지워지면 진행 중이던 캡처를 버리고, 다른 탭에서 scope가 바뀐 탭은 직접 `setScope()`를 부르거나 새로고침할 때까지 캡처하지 않습니다.

- **버전**: `version`으로 배포 뒤 옛 UI를 재생하지 않게 합니다.
- 복원 시 스크립트, 프레임, 이벤트 핸들러, 링크, 폼 전송 대상, 실행 가능한 URL을 제거합니다. 오버레이는 `inert`, `aria-hidden`이고 포인터 이벤트를 막습니다.
- `images: 'copy'`이면 가리지 않은 이미지의 픽셀이 저장 화면에 들어가, 화면이 만료(`ttl`)되거나 삭제될 때까지 남습니다. 주소만 저장하려면 `images: 'url'`을 쓰세요. 이미 사본이 든 화면은 그때 버립니다.
- IndexedDB는 암호화되지 않습니다. 같은 출처 저장소의 다른 데이터와 똑같이 다루세요.
- 여러 탭이 같은 사용자의 같은 경로를 캡처하면 Lastframe은 가장 최근에 캡처한 화면을 남깁니다. 새 화면을 저장하지 못해도 이전에 저장한 화면이 유효하면 다음 방문에서 다시 보일 수 있습니다.

## API

전체 API는 [영문 README](../README.md#api)를 참고하세요. 핵심은 `ready()`, `capture()`, `onCapture()`, `setScope()`, `clearFrames()`, `getRestoredFrame()`(코어)와 `createRoot()`, `useFrameReady()`(React)입니다.

## 언제 쓰나

| 잘 맞는 경우                                   | 다른 선택지가 나은 경우                        |
| ---------------------------------------------- | ---------------------------------------------- |
| 하루에도 여러 번 여는 대시보드, 관리 도구, CRM | 첫 방문 성능과 SEO: 서버 렌더링이나 정적 생성  |
| SSR을 도입할 수 없는 클라이언트 렌더링 앱      | 잠깐이라도 오래된 데이터를 보이면 안 되는 화면 |
| 느린 기기와 네트워크                           | 재방문이 드문 페이지                           |

## FirstTx에서 옮겨 오기

Lastframe은 `@firsttx/prepaint`의 후속 프로젝트입니다. [마이그레이션 가이드](./migration.md)를 참고하세요.

## 라이선스

MIT © [joseph0926](https://github.com/joseph0926)
