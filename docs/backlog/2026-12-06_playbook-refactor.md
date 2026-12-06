# Привести kanalveschaniya к плейбуку

Проект старше плейбука и сейчас не соответствует профилю `service`. Догоняем проект под правила,
а не ослабляем правила под проект: отступления не записываются, всё перечисленное — долг.

Рефакторинг уже идёт в ветке `refactor/playbook-service` (рабочее дерево, не закоммичено): порты
перенесены в `application/ports`, репозитории — в `application/repositories` и
`infrastructure/repositories`, юс-кейсы переписаны на классы с `execute`, появился `composition/`
с модулями и `root.module.ts`, конфиг переведён на `loadConfig(env)` с zod. Остаток ниже; перед
работой сверяться с кодом ветки, состояние меняется.

- **Вход в приложение** — `main.ts` ещё импортирует старые пути (`application/download-job`,
  `infrastructure/repository/*`) и читает `process.env.DATA_DIR` мимо конфига; переключить на
  `composition/` и `loadConfig`.
- **Файлы стадии** — проверить, что работа с артефактом идёт через `staged-file.port`, без
  `fs/promises` в юс-кейсах (`uc-07`, `bnd-03`).
- **Сборка** — довести `composition/` до `composeApp()` и барреля `index.ts`, убрать выбор
  реализаций из `main.ts` (`bnd-04`, `bnd-05`, `nam-03`, `nam-04`).
- **Имена** — `infrastructure/repository/` → `repositories/` (`uc-05`, дерево профиля); старые
  файлы убрать после переезда.
- **Документация** — `docs/agents/*` → плоская `docs/` (`planning.md`, `testing.md`), как в
  остальных репозиториях; `AGENTS.md` с версией плейбука и профилем — после рефакторинга.

Источник решений — `iwwwanow_architecture/docs/backlog/2026-12-06_playbook-review-decisions.md`.
