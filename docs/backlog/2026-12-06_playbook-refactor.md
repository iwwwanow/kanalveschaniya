# Привести kanalveschaniya к плейбуку

**Сделано (2026-12-06), ветка `refactor/playbook-service`.** Проект старше плейбука и не
соответствовал профилю `service`; приведён под правила, а не правила под проект. Отступления не
записывались.

- **Юс-кейсы** — `application/use-cases/*.use-case.ts`, классы с единственным `execute` (`uc-01`).
- **Порты** — `application/ports/`, репозитории — `application/repositories/` (`uc-04`, `uc-05`);
  telegram-only репозитории (`reply-refs`, `resource-refs`, `users`) остались в
  `infrastructure/repositories/` интерфейсом рядом с реализацией — это техническое хранилище
  Telegram, application о нём не знает.
- **Файл стадии** — через `StagedFilePort` (size/exists/stage/remove), `fs`/`path`/`Bun.file` в
  юс-кейсах больше нет (`uc-07`, `bnd-03`); время — через `ClockPort` (`tst-03`).
- **Сборка** — `composition/`: `buildInfrastructure` → `buildApplication` → `buildPresentation` →
  `composeApp(config)`, `main.ts` только lifecycle (`bnd-04`, `bnd-05`); баррели слоёв и
  директорий (`nam-03`, `nam-04`).
- **Конфиг** — `loadConfig(env)` на zod в `src/config.ts`, единственное чтение `process.env`,
  `DATA_DIR` в схеме (`rel-01`). Прокси-переменные окружения для Bun fetch выставляются в `main.ts`.
- **Имена** — `infrastructure/repository/` → `infrastructure/repositories/` (`uc-05`, дерево
  профиля); адаптеры/репозитории — классы (`*.adapter.ts`, `*.repository.ts`).
- **Тесты** — unit рядом с кодом (`*.test.ts`, `*.use-case.test.ts`), интеграционные на реальной
  SQLite в `tests/` + `tests/harness.ts` (`nam-02`, `uc-03`, `tst-04`). 75 тестов, typecheck зелёные.
- **CI** — job `test` в `release.yml` (тот же `oven/bun` образ): `bun install --frozen-lockfile`,
  typecheck, `bun test`; релиз ждёт его (`tst-01`, `tst-02`).
- **Документация** — `docs/agents/*` → плоская `docs/` (`planning.md`, `testing.md`); `list.md`
  удалён (перекрыт planning), `docs/manual/planning.md` → `docs/backlog/2026-12-06_soundcloud-account-farming-notes.md`;
  `AGENTS.md` с плейбуком `v1.0.0`, профилем `service` и отступлениями (`doc-04`), `CLAUDE.md`
  ссылается на него.

## Осталось вне этого захода

- **Плейбук** — ссылки-эталоны в `iwwwanow_architecture/docs/rules/` (`db-01`, `rel-02/04/05/06/07/08`,
  `txt-01`, `uc-07`) указывают на старые пути и обновляются задачей плейбука. `uc-06` называет
  эталоном `telegram-client/send-media.ts`, который `nam-01` не допускает — расхождение правил,
  не проекта.
- **`@iwwwanow/eslint-config`** (пункт F ревью) — машинные проверки `bnd`/`nam` появятся, когда
  появится пакет; сейчас соблюдение им — руками.

Источник решений — `iwwwanow_architecture/docs/backlog/2026-12-06_playbook-review-decisions.md`.
