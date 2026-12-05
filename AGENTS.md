# AGENTS.md

- CLAUDE.md는 `@AGENTS.md` 한줄만 유지한다.
- 남은 일의 상태는 `docs/todo.md`가 소유한다. 할 일을 등록하거나 진행하거나 끝내면 그 문서를 함께 고친다.
- 저장소 루트가 배포 패키지 `lastframe`이고, `demo/`는 별도 package.json 없이 루트 의존성으로 도는 데모다. Vite가 자기 참조로 `dist/`를 읽는다.
- pnpm workspace(`packages`)를 다시 두지 않는다. workspace가 있으면 Changesets가 루트 패키지를 찾지 못해 릴리스가 실패한다.
- 변경의 완료 검증은 `pnpm verify`다. PR CI는 여기에 `pnpm audit --audit-level=high`와 데모 빌드를 더해 실행한다.
- 데모와 `check:package`는 `dist/`를 읽으므로 `pnpm build` 뒤에 실행한다. `pnpm demo`와 `pnpm demo:build`는 빌드를 포함한다.
- 부트 스크립트 변형 파일 이름은 `tsdown.config.ts`와 `src/build/boot-script.ts`가 함께 소유한다.
- npm trusted publisher는 `npm stage publish`만 허용한다. `release.yml`은 머지된 PR이 `package.json`의 version을 바꿨고 그 버전이 npm에 없을 때만 stage한다. 공개는 npmjs.com의 승인이 결정하고, 승인된 버전의 태그와 릴리스는 `github-release.yml`이 예약 실행으로 npm에 기록된 커밋(`gitHead`)에 만든다.
- `GITHUB_TOKEN`은 workflow 파일이 main과 다른 커밋에 태그를 만들지 못한다. stage한 버전이 승인되기 전에 `.github/workflows`를 바꾸면 그 버전의 태그는 관리자 계정으로 push한다.
- `.github/workflows/pr.yml`의 워크플로 이름 "Pull Request"는 `release.yml`의 `workflow_run` 트리거가 참조하므로 바꾸지 않는다.
