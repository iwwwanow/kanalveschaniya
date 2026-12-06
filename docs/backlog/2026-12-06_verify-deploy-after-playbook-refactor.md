# Проверить рефакторинг на проде после раскатки

Рефакторинг под плейбук (`refactor/playbook-service`, коммиты `85b22e7`/`95654fc`/`7ca8c11`)
вмерджен в `master` и запушен 2026-12-06; semantic-release выпустит новую версию и образ
`ghcr.io/iwwwanow/kanalveschaniya:latest`. Через пару дней проверить, что бот жив после раскатки.

- Логи пода: нет `uncaught exception`/краш-лупа, нет токена в логах, воркеры поднялись
  (`N download + M delivery workers started`), bot «started», нет `unhandled rejection`.
- Работа: одиночный трек, повторный запрос (кэш из канала), `/status`, `/healthz` — 200.
- CI: job `test` (typecheck + тесты в `oven/bun:1.3`) зелёный; при падении релиз не должен был уйти.

Живой Telegram/yt-dlp в сессии рефакторинга не проверялись, поэтому это первая проверка новой
структуры на коде в проде. Подробности — `docs/diary/2026-12-06_playbook-refactor.md`,
список изменений — `docs/backlog/2026-12-06_playbook-refactor.md`.
