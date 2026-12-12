# AGENTS.md

- CLAUDE.md는 `@AGENTS.md` 한줄만 유지한다.
- 남은 일의 상태는 `docs/todo.md`가 소유한다. 할 일을 등록하거나 진행하거나 끝내면 그 문서를 함께 고친다.
- 저장소 루트가 배포 패키지 `lastframe`이고, `demo/`는 별도 package.json 없이 루트 의존성으로 도는 데모다. Vite가 자기 참조로 `dist/`를 읽는다.
- pnpm workspace(`packages`)를 다시 두지 않는다. workspace가 있으면 Changesets가 루트 패키지를 찾지 못해 릴리스가 실패한다.
- 변경의 완료 검증은 `pnpm verify`다. PR CI는 여기에 `pnpm audit --audit-level=high`와 데모 빌드를 더해 실행한다.
- 데모와 `check:package`는 `dist/`를 읽으므로 `pnpm build` 뒤에 실행한다. `pnpm demo`와 `pnpm demo:build`는 빌드를 포함한다.
- 부트 스크립트 변형 파일 이름은 `tsdown.config.ts`와 `src/build/boot-script.ts`가 함께 소유한다.
- npm trusted publisher는 `npm stage publish`만 허용한다. `release.yml`은 머지된 PR이 `package.json`의 version을 바꿨고 그 버전이 npm에 없을 때만 stage한다. 공개는 관리자의 2FA 승인이 결정하고, 승인된 버전의 태그와 릴리스는 `github-release.yml`이 npm에 기록된 커밋(`gitHead`)에 만든다. npm은 승인을 알리지 않고 예약 실행은 몇 시간씩 밀리므로, 그 워크플로는 `pnpm run release:approve`와 stage 뒤 `release.yml`이 띄우는 `wait-for-npm-approval.yml`(약 5.5시간 대기)이 실행한다. 대기를 `release.yml` 안에 두면 그 워크플로의 동시 실행 그룹을 몇 시간 붙잡아 뒤따르는 Release 실행이 밀리거나 취소된다.
- npm에 공개됐는데 GitHub 릴리스가 없는 버전은 AI가 잡는다. 릴리스, 버전, 배포를 다루는 작업과 PR 머지 뒤에는 `npm view lastframe versions --json`의 버전 가운데 자리표시 `0.0.0-stage`를 뺀 각 버전에 `gh release view lastframe@<버전>`이 있는지 확인하고(`gh release list`는 기본 30개만 보여 준다), 읽기 전용 요청이면 조회 결과만 보고한다. 인증이나 통신 오류 등 조회 실패를 누락으로 보지 않는다. 쓰기가 허용된 작업에서 공개된 버전의 릴리스 누락이 확인되면 기존 승인에 따라 한 번만 `gh workflow run github-release.yml --ref main`을 실행한 뒤 태그와 릴리스가 생겼는지 확인해 보고한다(2026-12-11 사용자 결정: "사람이 놓쳐도 ai가 잡아주게"). 실행이 실패하면 그 로그의 안내를 보고하고 태그를 직접 만들거나 push하지 않는다.
- `GITHUB_TOKEN`은 workflow 파일이 main과 다른 커밋에 태그를 만들지 못한다. stage한 버전이 승인되기 전에 `.github/workflows`를 바꾸면 그 버전의 태그는 관리자 계정으로 push한다.
- `.github/workflows/pr.yml`의 워크플로 이름 "Pull Request"는 `release.yml`의 `workflow_run` 트리거가 참조하므로 바꾸지 않는다.
