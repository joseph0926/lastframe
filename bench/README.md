# Lastframe 벤치마크

다른 앱에서 Lastframe의 성능을 측정해도 측정 조건과 회차별 결과를 이 저장소의 `bench/`에 남기고, 아래 목록에서 해당 기록으로 연결한다.

- [외부 웹앱에서 재방문 후 한 번에 항목 열기](external-revisit/README.md) — Pangea Recipes와 Vaultisse에서 첫 클릭을 비교했다. [후속 시험](external-revisit/follow-up.md)에서는 저장 한도를 분석하고 IT-Tools와 Memos에서 선택 전달이 필요한 조건을 확인했다.
- [기본 설치만으로 얻는 이익](default-install/README.md) — Memos와 react-admin 데모에 0.3.0을 README대로 설치해 미사용, 기본 설치, 준비 신호 추가의 세 조건을 비교했다. 시험 도구가 Lastframe을 주입하지 않은 첫 측정이다.
- [Stillfold 재방문과 첫 클릭](stillfold-revisit/README.md) — 같은 Mac 사진 앱에서 Lastframe을 켜고 껐을 때 첫 사진이 보이는 시각과 한 번의 클릭으로 사진이 열리는지를 비교한다.
- [이미지 해독 비용](decode-repro/README.md) — 저장 화면의 큰 사진이 실제 앱의 썸네일 준비를 얼마나 늦추는지 측정한다.
- [이미지 재요청 비용](refetch-cost/README.md) — 다른 출처의 이미지 사본을 만들려고 원본을 다시 받을 때 걸리는 시간과 요청 수를 비교한다.
