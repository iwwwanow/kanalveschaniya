# 2026-12-06 — приведение kanalveschaniya к плейбуку

## Откуда пришло

Плейбук `iwwwanow/architecture` (v1.0.0) после ревью от 06.12 разложил работы: `kanalveschaniya` —
известный долг профиля `service` (проект старше плейбука), его несоответствия не аргумент против
правил. Список — `docs/backlog/2026-12-06_playbook-refactor.md`, источник решений —
`iwwwanow_architecture/docs/backlog/2026-12-06_playbook-review-decisions.md`. Задача — догнать проект
под правила, отступления не записывать.

## Раскладка после рефакторинга

```
src/
├── domain/                 # Resource, QueueItem/QueueStatus, BlockReason, MAX_RETRIES/backoff — без I/O
├── application/
│   ├── ports/              # downloader, notifier, resource-store/delivery, staged-file, clock, worker-log
│   ├── repositories/       # queue, resource, error-log (доменное состояние)
│   ├── use-cases/          # классы с единственным execute (download-job, deliver-job, ...)
│   ├── shared/             # error-message.util
│   └── index.ts            # баррель слоя, реэкспортирует и domain
├── infrastructure/
│   ├── adapters/           # yt-dlp, telegram-notifier, telegram-channel-cache, fs-cache,
│   │                       # staged-file, system-clock; telegram-client/send-media — общий помощник
│   ├── repositories/       # sqlite-* + telegram reply-refs/resource-refs/users (интерфейс рядом с impl)
│   ├── db/, presentation/, localization/, workers/
│   └── index.ts
├── composition/            # infrastructure.module → application.module → presentation.module → root.module
├── config.ts               # loadConfig(env): zod-схема → AppConfig
├── logger.ts, redact.ts
└── main.ts                 # loadConfig → registerSecret → composeApp → lifecycle
```

## Ключевые решения

- **Порты в `application`, а не в `domain`** (`uc-04`): выбирая между Мартином и Эвансом
  (`docs/backlog/2026-10-06_ports-layer-placement.md`), взяли «порт принадлежит вызывающему».
  `domain` остался только моделью, поэтому `DownloadResult`, `NotifierPort`, `ResourceStorePort` и
  др. уехали в `application/ports`.
- **Telegram-репозитории — исключение из места объявления**: `reply-refs`, `resource-refs`, `users`
  не доменное состояние (application о них не знает), поэтому интерфейс живёт в
  `infrastructure/repositories/*.repository.ts` рядом с реализацией. Явное решение пользователя.
- **Баррель `application` реэкспортирует `domain`**: иначе `infrastructure` тянула бы `domain`
  напрямую, а `bnd-01` разрешает только `infra → application`. Внутри `application` модули
  импортируются напрямую (баррель на себя замкнул бы цикл).
- **`loadConfig(env)` на zod** (4.6.7, новая зависимость): единственное чтение `process.env`,
  `DATA_DIR` переехал в схему. Ошибка парсинга сворачивается в одну строку с ключами — `zod` сам
  печатает многострочный объект, для boot-лога это шум. Пустой `PROXY=""` считается незаданным;
  флаги сохранили старую семантику (`!== "false"` / `=== "true"`). Прокси для нативного fetch Bun
  (`HTTPS_PROXY`/`HTTP_PROXY`) выставляет `main.ts` после конфига.
- **Артефакт стадии и время — за портами** (`uc-07`, `bnd-03`, `tst-03`): `StagedFilePort`
  (size/exists/stage/remove) убрал `fs/promises`, `path` и `Bun.file` из юс-кейсов; `ClockPort`
  заменил `Date.now` в retry/backoff. Оба адаптера — `staged-file.adapter.ts`,
  `system-clock.adapter.ts`.
- **`createXxx`-фабрики → классы** (`uc-01`): юс-кейсы и адаптеры/репозитории теперь классы
  (`DownloadJobUseCase`, `YtDlpAdapter`, `SqliteQueueRepository`), зависимости — в конструктор
  объектом. `job-support.ts` разобран: `errorMessage` → `application/shared`, `failJob` стал
  приватным методом download-юс-кейса (использовался только там).
- **`telegram-client/send-media.ts` оставлен без скоупа**: `uc-06` прямо называет его эталоном,
  а `nam-01` такой скоуп не допускает — расхождение правил, не проекта. Записано в остаток.
- **Тесты переехали по `nam-02`/`uc-03`/`tst-04`**: unit рядом с кодом (`src/**/*.test.ts`,
  `*.use-case.test.ts`), на реальной SQLite — `tests/repositories.test.ts`, `tests/db-migration.test.ts`,
  общая обвязка — `tests/harness.ts` (из `helpers.ts`). Число тестов 71 → 75: добавился `config.test.ts`.
- **CI-гейт `tst-01`**: job `test` в `release.yml` (`oven/bun:1.3`, `bun install --frozen-lockfile`,
  typecheck, `bun test`), `release` ждёт его.

## Подводные камни

- `git mv` сразу стейджит переименования. Чтобы разложить работу на «код» и «доки», индекс после
  `git add src tests` пришлось расстейджить (`git restore --staged docs`) — иначе ренеймы доков
  уехали бы в первый коммит.
- Bun сам подхватывает `.env.local`; тесты раньше требовали `BOT_TOKEN` только из-за модульного
  синглтона `config` на импорте. После `loadConfig` адаптеры получают конфиг аргументом, и тесту
  yt-dlp больше не нужны env-заглушки.
- `stagedFile.size()` — это `stat`, а старый `Bun.file().size` на отсутствующем файле вернул бы `0`.
  Путь тот же (ошибка → ретрай), но текст ошибки теперь `ENOENT`, а не «файл 0 байт».
- Пока шла работа, в ветку прилетел чужой коммит `docs(backlog): playbook refactor status`
  (`71c18f6`) — заметка о прогрессе. На структуру кода не влияет, конфликтов нет.

## Проверки

- `bun run typecheck` — зелёный.
- `bun test` — 75 pass, 0 fail.
- `composeApp(config)` вживую на временном `DATA_DIR`: БД создаются, миграции применяются, модули
  собираются (`application: enqueueDownload, getUserQueueStatus, downloadJob, deliverJob,
  recoverStuckJobs, requeueBlockedJobs`).
- `loadConfig` руками: дефолты, coercion, `PROXY=""`, отсутствие `BOT_TOKEN`, оба стора выключены.
- Все три `*.d2` компилируются `d2`.
- Независимый ревью диффа: блокирующих дефектов нет.
- **Не проверено**: живой Telegram/yt-dlp и прод, CI-job `test` создан, но в GitHub ещё не запускался.

## Остаток

- Push ветки `refactor/playbook-service` и merge в `master` — решение пользователя (пока только
  локальные коммиты).
- Ссылки-эталоны в `iwwwanow_architecture/docs/rules/` (`db-01`, `rel-02/04/05/06/07/08`, `txt-01`,
  `uc-07`) указывают на старые пути (`src/application/download-job.ts`,
  `src/infrastructure/repository/...`) — по решению пользователя обновляются задачей плейбука.
- `@iwwwanow/eslint-config` (пункт F ревью) — машинные проверки `bnd`/`nam` появятся вместе с
  пакетом; сейчас соблюдение руками, конфига линтера в репозитории нет.
