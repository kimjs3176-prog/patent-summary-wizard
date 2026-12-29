---
name: Agri IP Summary (AIS)
colors:
  background: '#fafafa'
  foreground: '#0f1729'
  surface: '#ffffff'
  primary: '#167451'
  on-primary: '#ffffff'
  muted: '#f3f4f6'
  muted-foreground: '#606876'
  border: '#e5e7eb'
  destructive: '#d32222'
  hero-surface: '#152e27'
  hero-foreground: '#f5f9f7'
  hero-accent: '#8be4c3'
  hero-muted: '#b7cdc4'
typography:
  body:
    fontFamily: Noto Sans KR
    fontSize: 16px
    lineHeight: 1.75
    letterSpacing: '-0.012em'
  mobile-body:
    fontFamily: Noto Sans KR
    fontSize: 15.5px
    lineHeight: 1.68
  heading:
    fontFamily: Plus Jakarta Sans, Noto Sans KR
    fontWeight: 700
    letterSpacing: '-0.025em'
  home-title:
    fontSize: 30px
    fontSizeDesktop: 44px
    lineHeight: 1.18
rounded:
  base: 16px
  medium: 14px
  small: 12px
  pill: 9999px
spacing:
  unit: 4px
  page-inline-mobile: 12px
  page-inline-tablet: 16px
  page-inline-desktop: 24px
  section-gap: 24px
---

# Agri IP Summary (AIS) Design System

이 문서는 농식품분야 특허 AI 기술요약 서비스의 실제 화면과 코드에 이미 적용된 디자인 계약이다. 새 화면이나 수정 작업은 이 문서를 기준으로 하되, 실제 토큰 값은 `src/index.css`와 `tailwind.config.ts`에서 확인한다. 외부 서비스의 스타일을 그대로 복제하지 않는다.

## Visual Theme & Atmosphere

### Product scope

AIS는 6개 농업기관의 농식품 특허를 검색하고, AI 기술요약서와 사업화 분석을 읽고, 인쇄·PDF로 저장하는 서비스다. 나만의 특허찾기, 식품기술이전 협의체, 출원도우미 등의 연결 화면은 같은 시각 언어를 공유한다.

### Visual direction

- **Emerald Green + warm neutral**을 기본으로 한다. 깊은 녹색은 행동과 신뢰를, 따뜻한 흰색은 읽기 공간을 담당한다.
- **Apple식 절제와 Toss식 단단한 UI**를 결합한다. 장식보다 정보 위계, 명확한 상태, 빠른 조작을 우선한다.
- 본문 카드, 입력, 버튼은 `bg-card`, `bg-background` 같은 불투명한 표면을 사용한다. 새로운 glassmorphism 카드는 만들지 않는다. 기존 sticky 머리글과 검색창의 얇은 투명·blur는 chrome에 한정해 유지한다.
- 홈 히어로와 요약서 머리는 깊은 녹색의 단일 어두운 표면을 사용한다. 복잡한 복합 그라데이션으로 대체하지 않는다.
- 같은 정보를 화면과 주변 chrome에 반복해 보여 주지 않는다.

### Design principles

1. **정보가 먼저다.** 제목, 핵심 수치, 근거, 다음 행동이 장식보다 먼저 읽혀야 한다.
2. **상태를 숨기지 않는다.** 로딩, 부분 결과, 확인 보류, 오류, 빈 결과를 구분해 표시한다.
3. **한 가지 기준을 공유한다.** 서비스 목록, 색, 글꼴, 요약서 구조를 페이지별로 다시 정의하지 않는다.
4. **읽기와 인쇄를 함께 설계한다.** 화면에서 좋은 모양이 PDF에서 깨지면 완료가 아니다.
5. **접근성을 기본값으로 둔다.** 대비, 키보드 초점, 모바일 재배치, reduced-motion을 처음부터 포함한다.

## Primary tasks

- 통합검색에 특허 번호, 키워드, 문장, 질문을 입력하고 적합한 결과를 연다.
- 요약서에서 기술 내용, 사업화 점수, TRL, 시장, 규제, 유사 특허를 순서대로 읽는다.
- 요약서를 정확히 두 장의 A4 인쇄·PDF로 저장한다.
- 공통 메뉴와 홈의 정해진 진입점에서 다른 서비스로 이동한다.
- 휴대폰과 키오스크 환경에서도 같은 내용을 빠뜨리지 않고 이용한다.

## Colors

### Semantic tokens

색상은 HSL 채널 토큰으로 정의하고 `hsl(var(--token))` 형태로 사용한다. 새 화면에 임의 hex나 Tailwind 원색을 직접 넣지 않는다.

| 역할 | 토큰 | 현재 값 | 사용 |
|---|---|---|---|
| 페이지 배경 | `--background` | `60 5% 98%` | 따뜻한 흰색의 전체 배경 |
| 본문 | `--foreground` | `222 47% 11%` | 제목과 기본 텍스트 |
| 카드 | `--card` | `0 0% 100%` | 불투명한 콘텐츠 표면 |
| 주 행동 | `--primary` | `158 68% 27%` | 버튼, 활성 탭, 선택 상태 |
| 주 행동 위 글자 | `--primary-foreground` | `0 0% 100%` | 채워진 버튼과 배지 |
| 보조 표면 | `--secondary`, `--muted`, `--accent` | `220 14% 96%` | 옅은 배경과 hover 표면 |
| 보조 글자 | `--muted-foreground` | `220 10% 42%` | 설명과 메타 정보 |
| 경계 | `--border` | `220 13% 91%` | 카드와 구분선 |
| 입력 경계 | `--input` | `220 10% 58%` | 식별 가능한 입력 필드 |
| 초점 | `--ring` | `158 68% 30%` | 2px focus-visible ring |
| 오류 | `--destructive` | `0 72% 48%` | 오류와 파괴적 행동 |
| 경고 | `--warning` | `38 92% 50%` | 주의 상태 |
| 정보 | `--info` | `217 91% 60%` | 정보 상태 |

관리자 설정으로 바뀌는 색은 기존 `site_settings` 흐름을 사용한다. 페이지마다 별도 색을 다시 지정하지 않는다.

### Home hero and dark report head

| 역할 | 토큰 | 현재 값 |
|---|---|---|
| 어두운 표면 | `--home-hero-surface` | `165 38% 13%` |
| 기본 글자 | `--home-hero-foreground` | `150 25% 97%` |
| 강조 | `--home-hero-accent` | `158 62% 72%` |
| 보조 글자 | `--home-hero-muted` | `156 18% 76%` |

어두운 영역에서는 이 토큰을 사용하고, 본문의 `--muted-foreground`를 그대로 쓰지 않는다.

### Technology palette

기술 분야는 `food`, `bio`, `breeding`, `health`, `cosmetics`, `crop`, `machine`, `livestock`, `protection`, `environment`, `fertilizer`, `digital`, `other`의 13가지 tone을 사용한다. 각 tone은 `--technology-*`와 `--technology-*-surface` 쌍을 가진다.

- 카드에는 `technology-tile-<tone>`을 사용하고, 동적 클래스가 빠지지 않도록 Tailwind safelist를 유지한다.
- 분야색은 구분을 돕는 보조 신호다. 분야명과 건수를 함께 보여 색만으로 의미를 전달하지 않는다.
- 새로운 분야를 임의의 파란색·볼라색으로 추가하지 않고 공통 분류와 토큰을 먼저 갱신한다.

### Contrast and Hallmark floor

- 일반 텍스트는 실제 배경과 **4.5:1 이상**, 입력 경계와 초점 같은 비텍스트 UI는 **3:1 이상**을 유지한다.
- 제목을 한 가지 색으로 쓰고, 제목 안 한 단어만 강조색으로 바꾸지 않는다.
- 제목 위 eyebrow, tracked-capital/small-caps 레이블을 새로 만들지 않는다.
- 메타 정보를 가울뎃점으로 길게 잇지 않고, 링크 텍스트 끝에 `→` 문자를 장식으로 붙이지 않으며, 장식용 색 점을 상태 표시처럼 쓰지 않는다.
- 볼라·남색 그라데이션을 새 브랜드 표면으로 사용하지 않는다.
- 새 코드에는 `transition: all`과 `transition-all`을 쓰지 않고 필요한 속성만 지정한다. 텍스트는 11px 미만으로 내리지 않는다.

## Typography

### Font roles

- **본문:** `'Noto Sans KR', 'Inter', -apple-system, BlinkMacSystemFont, system-ui, sans-serif`
- **제목:** `'Plus Jakarta Sans', 'Noto Sans KR', -apple-system, system-ui, sans-serif`
- **숫자·코드:** 기존 mono 스택을 사용하고, 표와 수치에는 `tabular-nums`를 적용한다.
- 웹 폰트는 현재처럼 첫 화면을 막지 않게 불러온다. 새 폰트를 추가할 때는 한글 글리프, 실제 로딩, 라이선스를 함께 확인한다.

### Type scale and rhythm

| 역할 | 기준 |
|---|---|
| 기본 본문 | 16px, line-height 1.75, letter-spacing `-0.012em` |
| 휴대폰 본문 | 15.5px, line-height 1.68 |
| 휴대폰 입력 | 16px — iOS 자동 확대 방지 |
| 홈 대제목 | 30px, `md`에서 44px, line-height 1.18 |
| 일반 제목 | 굵게, line-height 1.18–1.3, letter-spacing `-0.025em` |
| 메타·보조 | 11–14px, 읽기 가능한 `muted-foreground` 사용 |

- 한글은 `word-break: keep-all`로 어절을 유지하고 `overflow-wrap: break-word`로 긴 번호와 URL만 넘긴다.
- 본문에는 `text-wrap: pretty`, 제목에는 `text-wrap: balance`를 사용한다.
- 장문을 억지로 한 줄에 넣기 위해 글자를 줄이지 않는다. 줄바꿈이나 세로 재배치를 먼저 선택한다.

## Layout and spacing

### Global frame

- 공통 프레임은 `PageLayout`을 사용한다. 페이지가 자체 머리글, 푸터, 홈 버튼을 다시 만들지 않는다.
- 기본 페이지 패딩은 `px-3 sm:px-4 md:px-6`, 기본 세로 여백은 `py-4 md:py-6`을 기준으로 한다.
- 홈의 주요 콘텐츠는 `max-w-5xl`, 요약서 본문은 최대 약 864px를 기준으로 한다.
- 간격은 Tailwind의 4px 기반 간격을 사용하고, 홈 섹션은 `space-y-6 md:space-y-7`처럼 일관되게 둔다.
- `border`와 얇은 구분선으로 영역을 나누고, 그림자는 카드가 배경에서 떠야 할 때만 사용한다.

### Home order

홈은 한 개의 세로 흐름을 유지한다.

1. 통합검색 히어로
2. 특허 인사이트
3. 공지·인기 검색·검색 기록
4. 이달의 추천 특허
5. 기술소개영상
6. 기술이전 안내

휴대폰에서는 세로로 쌓고, 기존처럼 영상·기술이전 안내의 더보기 상태를 사용할 수 있다. 임의의 서비스 카드 묶음을 추가하지 않는다.

### Radius and elevation

- 기본 radius는 `--radius: 1rem`이다. Tailwind `lg`는 16px, `md`는 14px, `sm`은 12px다.
- 탭, 배지, compact action에는 `rounded-full`을 사용한다.
- 카드와 입력은 같은 역할끼리 같은 radius를 사용하고, 임의의 새 radius 값을 만들지 않는다.
- 그림자는 `--shadow-card`, `--shadow-elevated`, `--shadow-glow` 등 기존 토큰을 사용한다. 카드마다 새 box-shadow를 만들지 않는다.

## Components and states

### Buttons and controls

- 공통 `Button`의 `default`, `outline`, `secondary`, `ghost`, `link` variant를 우선 사용한다.
- 주 행동은 채워진 `primary`, 보조 행동은 `outline` 또는 `secondary`로 구분한다.
- 모든 상호작용 요소는 `default`, `hover`, `focus-visible`, `active`, `disabled`를 고려한다. 비동기 작업에는 `loading`, 결과가 있는 작업에는 `empty`, `error`, `success`도 함께 설계한다.
- 초점은 2px `ring`과 적절한 offset으로 보이게 한다. 색만으로 선택·오류·성공을 구분하지 않는다.
- 아이콘 전용 버튼에는 `aria-label`을 붙이고, 장식 아이콘에는 `aria-hidden="true"`를 사용한다.
- 링크를 버튼처럼 보이게 할 때는 `Button asChild`와 `Link`를 사용한다.

### Navigation

- 서비스 이름, 설명, 그룹, 아이콘은 `src/lib/services.ts`에서 한 번만 정의한다.
- 데스크톱 머리글은 서비스별 badge link를 사용하고 현재 페이지만 채운다. `더보기` 메뉴를 추가하지 않는다.
- 홈은 로고가 담당한다. 무상기술이전, 식품기술이전 협의체, 기술소개영상은 정해진 홈 영역에 둔다.
- `lg`에서 `xl` 사이에는 머리글이 두 줄로 배치될 수 있고, `lg` 미만에서는 전체 메뉴 panel이 모든 서비스를 보여 준다.
- `headerRight`에는 해당 페이지의 행동만 둔다.

### Home search hero

- 깊은 녹색 표면, 얕은 canvas 네트워크 애니메이션, 흰색 검색 표면을 사용한다.
- 통합검색과 나만의 특허찾기는 같은 tab group에 둔다. 출원도우미는 노출이 켜져 있을 때 tab 옆 강조 badge를 사용한다.
- 무상기술이전과 식품기술이전 협의체는 히어로 하단의 별도 CTA 행에 두고 휴대폰에서는 한 열로 쌓는다.
- 검색과 결과 화면은 같은 `SmartSearchBox`를 사용한다. 입력의 번호·키워드·문장·질문 분류와 로딩·오류 상태를 화멘다 다르게 만들지 않는다.
- 대화형 상담이 열리면 기존 compact 상태처럼 제목과 여백을 줄이고, 입력창이 화면 아래로 밀리지 않게 한다.

### Cards, lists, charts

- 카드는 불투명한 표면, 얇은 경계, 절제된 그림자를 사용한다. 좌측 색 띠만으로 강조하지 않는다.
- 긴 설명 목록 대신 짧은 레이블, 번호 step strip, badge, 간결한 표를 사용한다.
- 그래프는 전체 폭을 채우는 장식용 막대보다 수치, 짧은 고정 막대, 작은 ring을 우선한다.
- 표는 열의 의미와 단위를 유지하고, 좁은 화면에서는 글자를 깨뜨리는 대신 행을 재배치하거나 명명된 scroll 영역을 사용한다.

### Patent summary

- 요약서는 **한 열**로 읽는다. 깊은 녹색 머리에 명칭, 기본 정보, 키워드를 두고, 점수·TRL strip과 본문 섹션을 위에서 아래로 배치한다.
- 머리의 기본 정보를 본문에 반복하지 않는다. 상단에 별도 `핵심 요약` 카드를 추가하지 않는다.
- 각 섹션은 굵은 상단 rule, 작은 분야 레이블, 큰 질문형 제목, lead sentence로 시작한다.
- `무엇을 해결하나요?`만 텍스트와 대표 도면의 두 열을 사용할 수 있으며 640px 미만에서는 한 열로 쌓는다.
- 예상 규제와 기능이 비슷한 특허는 짧은 두 열 목록을 사용하고, 종합 의견으로 마무리한다.
- 본문을 접어 숨기지 않는다. `**강조**`는 기존 marker highlight로 표현하고 문장 분할이 강조 구간을 자르지 않게 한다.
- 기술영상 카드는 화면에서는 재생할 수 있지만 인쇄·PDF에서는 숨긴다.

### Feedback and loading

- 늦게 도착하는 콘텐츠는 자리를 미리 확보해 layout shift를 막는다. 기존 `min-h-screen`, summary placeholder, 고정 side column을 유지한다.
- 로딩 문구는 진행 상태를 설명한다. 분석 중인 점수를 `평가 보류`처럼 완료된 실패 상태로 표시하지 않는다.
- 오류는 원인과 다음 행동을 짧게 알리고, 같은 화면에서 다시 시도할 수 있게 한다.
- 성공 toast는 보조 확인 수단으로만 사용하고, 화면의 실제 상태 변경을 대신하지 않는다.

## Responsive and platforms

- 기본 breakpoint는 Tailwind의 `sm` 640px, `md` 768px, `lg` 1024px, `xl` 1280px, `2xl` 1400px을 따른다. 모바일 판정은 기존 `useIsMobile`의 768px 기준을 사용한다.
- **320px 폭과 200% 확대**에서도 페이지 가로 넘침이 없어야 한다. 긴 특허 번호, 표, 메뉴, 검색창을 우선 확인한다.
- 휴대폰 검색 overlay는 기존 120px 상단 offset과 불투명한 배경을 유지한다. 저사양 기기를 위해 새로운 mobile blur를 추가하지 않는다.
- 키오스크와 글자 크기 설정은 공통 머리글·전체 메뉴의 기존 진입점을 사용한다.
- `lg` 이상 요약서는 왼쪽 196px 빠른 이동, 오른쪽 240px 만족도 column을 유지할 수 있다. 그 미만에서는 본문 다음에 배치한다.
- 다크 토큰은 유지하되, 사용자가 요청하지 않으면 새 light/dark 전환 버튼을 추가하지 않는다.

## Motion

- 기본 전환은 200–300ms의 부드러운 easing을 사용하고, 필요한 속성만 transition한다.
- 기존 `fade-up`, `fade-in`, `scale-in`, `float`, `breathe`, `btn-press`를 우선 사용한다. 새 애니메이션을 페이지마다 만들지 않는다.
- 홈 canvas 애니메이션은 배경 역할에 그치고 검색과 읽기를 방해하지 않는다.
- `prefers-reduced-motion: reduce`에서는 장식 애니메이션과 이동을 멈추거나 크게 줄인다. 기능과 정보는 그대로 남긴다.
- splash 동안 entrance animation을 기존 방식으로 일시 정지하고, 첫 화면이 빈 흰색으로 보이지 않게 한다.

## Voice and content

- 기본 언어는 한국어다. `Agri IP Summary`, `AIS`, `TRL`, `IPC`처럼 필요한 영문 이름만 유지한다.
- 짧고 정중한 평서문을 사용한다. 전문 용어를 설명하되 과장된 AI 표현이나 보장 문구는 쓰지 않는다.
- 공식 근거와 AI 추정치를 구분한다. 확인하지 못한 권리자·규제·시장 수치를 확정된 사실처럼 표시하지 않는다.
- 특허 번호, 기관명, 법령명, 수치를 임의로 만들지 않는다. 한글 조사를 정규식으로 자동 교정하지 않는다.
- 개인정보를 요구하는 문구나 입력을 새로 만들지 않는다. 방문·검색은 횟수만 센다는 기존 안내와 충돌하지 않게 한다.

## Assets and icons

- 아이콘은 `lucide-react`를 사용하고 같은 맥락에서는 크기와 선 굵기를 맞춘다.
- 현재 공통 머리글의 브랜드 표시는 `FileText` 아이콘과 `gradient-accent`를 사용한다. 별도 로고로 바꿀 때는 favicon과 인쇄 표시도 함께 확인한다.
- 특허 도면은 원본 비율을 유지하고, 로딩 실패 시 빈 깨진 이미지를 남기지 않는다.
- 영상과 썸네일은 기존 저장소 연동을 사용한다. 외부 URL을 임의로 만들거나 공개 범위를 넓히지 않는다.

## Print and PDF

- 인쇄와 PDF 다운로드는 **정확히 두 장의 A4**를 유지한다. 화면용 임의 변경이 세 장으로 만들면 실패다.
- 인쇄·PDF 본문은 **8.6pt** 기준을 유지하고, 기존 `fitDatasheet`의 축소 한계와 페이지 경계를 사용한다. 내용을 임의로 잘라 내지 않는다.
- 두 장의 구성은 `DatasheetReport`의 1쪽 기술·활용, 2쪽 시장·사업화·규제·유사 특허·종합 의견을 따른다.
- PDF capture에서는 html2canvas의 1px 기준 이미지가 inline으로 남아야 하며, 강조는 줄별 band로 그린다. badge와 강조를 바꾼 뒤에는 실제 다운로드 PDF를 확인한다.
- 브라우저 인쇄와 PDF 다운로드는 별도 경로다. 한쪽만 보고 다른쪽을 통과로 간주하지 않는다.
- 권리자 조회가 끝나지 않은 부분 PDF는 기존처럼 `현 권리자: 확인 보류`로 표시한다.

## Accessibility

- 각 페이지는 하나의 `h1`을 가지며, 공통 머리글의 브랜드명은 제목으로 중복하지 않는다.
- `본문 바로가기` 링크와 visible focus를 유지한다.
- 폼에는 보이는 label 또는 정확한 `aria-label`을 제공하고, 오류는 해당 필드와 연결한다.
- 상태는 색과 함께 텍스트·아이콘·형태로 전달한다.
- Lighthouse 목표는 기존처럼 CLS 0.1 미만, accessibility 95 이상이다. 새 콘텐츠는 자리를 예약하고 아이콘 버튼의 이름을 확인한다.

## Governance

### Authority and application priority

1. 사용자의 현재 명시 요청
2. 이 문서와 실제 semantic token
3. `src/index.css`, `tailwind.config.ts`, 공통 컴포넌트의 현재 구현
4. 외부 레퍼런스는 참고만 하며 프로젝트 값으로 자동 승격하지 않음

### Source files

- 색·글꼴·그림자·모션·인쇄: `src/index.css`, `tailwind.config.ts`
- 서비스와 메뉴: `src/lib/services.ts`, `src/components/layout/SiteNav.tsx`
- 공통 프레임: `src/components/layout/PageLayout.tsx`
- 홈 검색: `src/components/HomeSearchHero.tsx`, `src/components/SmartSearchBox.tsx`
- 요약서: `src/components/PatentSummary/toss/DatasheetReport.tsx`, `src/lib/datasheet.ts`

### Change rules

- 새 색·radius·그림자를 임의로 만들지 말고 기존 토큰을 사용한다. 토큰을 바꾸면 관련 화면과 인쇄를 함께 확인한다.
- 페이지 전용 서비스 메뉴, 홈 버튼, 서비스 카드 묶음을 다시 만들지 않는다.
- `.claude`는 설치 도구가 관리하는 스킬 묶음이므로 직접 고치지 않는다.
- 동작과 데이터 구조를 바꾸지 않는 디자인 작업에서는 검색·분석·권한 로직을 수정하지 않는다.
- 이 문서의 값과 실제 코드가 달라지면 코드만 몰래 바꾸지 말고 문서도 같은 변경에서 갱신한다.

### Required verification

- 정적 검사: `npx eslint .`
- 회귀 검사: `bunx vitest run`
- 화면 검사: 실제 consumer route를 PC와 휴대폰 크기로 확인하고, 가로 넘침·초점·로딩·오류를 본다.
- 인쇄 검사: `scripts/smoke.mjs`의 두 쪽 검사와 실제 브라우저 인쇄·PDF 다운로드를 구분해 확인한다.
- 확인하지 못한 항목은 통과로 표시하지 않는다.
