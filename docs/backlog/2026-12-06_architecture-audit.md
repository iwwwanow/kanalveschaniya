# Аудит архитектуры — kanalveschaniya, service, 2026-12-06

Плейбук: `v1.0.0` по `AGENTS.md`; рабочее дерево плейбука на 18 коммитов впереди тега
(`arch-bnd-08` помечен `Since: 1.1.0`, релиза нет, `CHANGELOG.md` в плейбуке отсутствует).
Проверки проекта: `bun run typecheck` — зелёный, `bun test` — 75 pass / 0 fail, линтера в проекте нет.

## Сводка

Проект приведён к профилю `service` рефакторингом 2026-12-06
(`docs/diary/2026-12-06_playbook-refactor.md`): слои, баррели, composition, порты, конфиг, тексты,
миграции и CI-гейт тестов соответствуют правилам. Осталось три вида долга: машинных проверок нет
вовсе (линтера нет, поэтому `bnd`/`nam` держатся только на ревью), часть «unit»-тестов юс-кейсов
поднимает реальную SQLite и реальные адаптеры, и два правила надёжности (`rel-05`, `rel-08`) не
выполнены. Отступления при этом не записаны — `AGENTS.md` утверждает обратное.

## Нарушения

| Правило | Где | Что не так | Категория |
|---|---|---|---|
| arch-tst-01 | `package.json:7-13`, `.github/workflows/release.yml:29-32` | в проекте нет линтера: ни конфига, ни скрипта `lint`, в CI только typecheck и тесты. Правила с `Enforced by: eslint-plugin-boundaries` / `check-file` / `import-x` (`bnd-01`, `bnd-03`, `bnd-04`, `bnd-08`, `nam-01`, `nam-04`, `uc-01`, `uc-05`, `uc-08`) фактически держатся на ревью | обсуждаемое |
| arch-uc-03, arch-tst-04, arch-bnd-01 | `src/application/use-cases/{download-job,deliver-job,recover-stuck-jobs,requeue-blocked-jobs,get-user-queue-status}.use-case.test.ts`, `tests/harness.ts:6-11`, `:131-134` | тесты рядом с юс-кейсами поднимают реальную SQLite (`SqliteQueueRepository`) и реальные адаптеры (`StagedFileAdapter`, `SystemClockAdapter`); `application` в тестах импортирует `infrastructure` — обратное направление слоёв. По `tst-04` это интеграционные сценарии, их место — `tests/` | обсуждаемое |
| arch-uc-03 | `src/application/use-cases/enqueue-download.use-case.ts` | у сценария нет теста рядом: шесть юс-кейсов, пять тестов — `enqueue-download.use-case.test.ts` отсутствует | безопасно |
| arch-doc-04 | `AGENTS.md:9` | «Deviations: none recorded», хотя отступления есть: интерфейсы telegram-репозиториев объявлены в `infrastructure/repositories/` (`telegram-reply-refs.repository.ts:7` — отступление от `uc-05`), машинных проверок `bnd`/`nam` нет | безопасно |
| arch-nam-03, arch-nam-04 | `src/infrastructure/adapters/telegram-client/` (нет `index.ts`), `telegram-notifier.adapter.ts:5`, `telegram-channel-cache.adapter.ts:6` | общий помощник двух адаптеров импортируется глубоким путём `./telegram-client/send-media`, барреля у директории нет | безопасно |
| arch-doc-02 | `docs/diagrams/core.d2` | ~37 узлов при «до ~12»; при этом файл — эталон самого правила | безопасно |
| arch-rel-05 | `src/infrastructure/adapters/yt-dlp.adapter.ts:173`, `src/infrastructure/adapters/telegram-client/send-media.ts:46` | у внешних вызовов нет таймаута (`Bun.spawn` без лимита, `fetch` без `AbortSignal`); `sendMedia` отдаёт наверх сырой `description` Telegram | рискованно |
| arch-rel-08 | `src/infrastructure/presentation/health-server.ts:11-33` | `/healthz` проверяет только heartbeat event loop; доступность БД (`SELECT 1` дёшев) не проверяется — `docs/backlog/2026-10-15_healthz-no-db-check-docker-no-restart.md` | рискованно |

## Обсуждаемые

- **`tst-01` (линтер).** Чинится не в проекте: в дневнике рефакторинга зафиксировано, что машинные
  проверки появятся вместе с `@iwwwanow/eslint-config`, которого ещё нет. Писать свой конфиг сейчас —
  решение пользователя, а не механическая правка; пока это отступление, которое надо записать.
- **`uc-03`/`tst-04` (тесты на реальной SQLite).** Это не конфликт правил, а неверное место проверки.
  Часть правила в этом проекте физически живёт в SQL: `requeueByBlockReason` раскладывает
  `retry_after` стаггером через `ROW_NUMBER() OVER`, а «какие строки считать зависшими» задано в
  `WHERE` у `findStuckProcessing`/`findStuckDelivering`. Фейк порта проверит фейк. Поэтому SQL-семантику
  надо держать в `tests/repositories.test.ts` (там уже есть stuck-запросы, но нет стаггера), а
  `*.use-case.test.ts` — на фейках, про то, что сценарий делает с найденными строками. Работа — не
  механический перенос, а переписывание пяти файлов, поэтому отдельной задачей.
- **`rel-05` (таймауты).** Единого бюджета нет: `-J` по сети отвечает секунды, скачивание трека —
  минуты. Нужен отдельный лимит на вызов и поведение при обрыве (transient → retry), иначе ретрай
  съест попытку на медленном, но живом скачивании. `sendMedia` без `AbortSignal` на 50 МБ через
  CONNECT-прокси — тот же риск.
- **`rel-08` (healthz и БД).** Добавить `SELECT 1` дёшево, но по бэклогу 15.10 этого мало: docker не
  рестартует `unhealthy`, поэтому проверка должна приводить к выходу процесса, а это меняет lifecycle
  в `main.ts`. Без решения по рестарту проверка даст ложное спокойствие.
- **Вне групп правил.** `data/cookies.txt` (217 КБ, 1872 строки, экспорт куки браузера для yt-dlp) и
  `data/archive.txt` лежат в git с первого коммита `edd3e21`, хотя `data/` в `.gitignore` — файлы
  остаются отслеживаемыми. К плейбуку отношения не имеет, но это действующие учётные данные в
  репозитории.

## Предложения по плейбуку

1. **`arch-nam-01` — закрытый список скоупов не покрывает профиль `service`.** Доказательство:
   `src/redact.ts`, `src/infrastructure/db/{app-db,telegram-db,schema-utils}.ts`,
   `src/infrastructure/db/schema/*.ts`, `src/infrastructure/presentation/{telegram-bot,health-server,extract-url}.ts`,
   `src/infrastructure/workers/queue-poller.ts`, `src/infrastructure/localization/t.ts`,
   `src/infrastructure/adapters/telegram-client/send-media.ts` — ни один не попадает ни в скоуп, ни в
   исключения, а `Enforced by: eslint-plugin-check-file` упал бы на всём дереве. Предлагается добавить
   скоупы `db`, `worker`, `bot`/`handler`/`health`, `localization` и внести `redact.ts` в исключения
   (рядом с `logger.ts`), либо расширить исключения директориями `infrastructure/presentation/`,
   `infrastructure/db/`, `infrastructure/workers/` для `service`. Статус — `draft`, изменение `minor`.
2. **`arch-uc-06` и `arch-nam-01` противоречат друг другу.** `uc-06` называет эталоном
   `kanalveschaniya/src/infrastructure/adapters/telegram-client/send-media.ts`, а `nam-01` такой скоуп
   не допускает. Закрывается тем же изменением `nam-01` (пункт 1).
3. **`arch-tst-04` не говорит, где проверять правило, живущее в SQL.** `requeueByBlockReason`
   (стаггер `retry_after`) и `findStuck*` (фильтр по статусу) — правило в запросе, а не в юс-кейсе.
   Предлагается дописать в `tst-04`: SQL-семантику проверяет интеграционный тест репозитория в
   `tests/`, юс-кейс рядом с кодом проверяется на фейках; дублировать одно другим не нужно. Статус
   `draft`, изменение `patch`.
4. **`arch-doc-02` — эталон нарушает собственный лимит.** `kanalveschaniya/docs/diagrams/core.d2`
   содержит ~37 узлов при «до ~12». Либо правило разрешает «карту слоёв» с детализацией отдельными
   диаграммами (тогда лимит относится к детальным), либо эталон меняется на сокращённый `core.d2`.
   Проект может сократить диаграмму (детали уже в `core.infrastructure.ports.d2` и
   `core.infrastructure.telegram.d2`), но правило должно сказать, какой вариант канонический.
5. **`arch-tst-01` не имеет состояния «линтера ещё нет».** Требование «lint гейтит релиз» при
   отсутствии пакета с конфигом заставляет либо писать конфиг на месте, либо молча нарушать правило.
   Предлагается разрешить записанное отступление с датой и условием снятия — до появления
   `@iwwwanow/eslint-config`.

## Отступления и дрейф версии

- В `AGENTS.md` отступлений нет, хотя фактически их два: интерфейсы telegram-репозиториев в
  `infrastructure/` (решение пользователя, зафиксировано только в дневнике) и отсутствие машинных
  проверок `bnd`/`nam`.
- Версия в `AGENTS.md` — `v1.0.0`, это последний тег плейбука. Рабочее дерево плейбука на 18 коммитов
  впереди: добавлены `arch-bnd-08` (`Since: 1.1.0`) и `arch-rel-09` (`proposed`), обновлены эталоны.
  `CHANGELOG.md`, на который ссылается `docs/process.md`, в плейбуке отсутствует, поэтому дрейф версии
  проверен по `git log`, а не по релизным заметкам. Аудит выполнен по текущему дереву; на `v1.0.0`
  расхождений с ним по проверенным группам нет, кроме отсутствующего `bnd-08`.

## Открытые вопросы

- Записывать отступления в `AGENTS.md` как есть или сначала закрыть те, что закрываются (баррель,
  диаграмма), и записать только неустранимые сейчас?
- Линтер: ждать `@iwwwanow/eslint-config` или поднимать локальный конфиг в этом проекте?
- Тесты юс-кейсов: брать переписывание пяти файлов на фейки + перенос SQL-проверок в
  `tests/repositories.test.ts` в этот заход или отдельной задачей?
- `rel-05`/`rel-08`: брать в этот заход или отдельной задачей — оба меняют поведение процесса.
- `data/cookies.txt`: вычистить из истории или ограничиться удалением из индекса и ротацией куки?

## Что применено (2026-12-06)

- `nam-03`/`nam-04`: `infrastructure/adapters/shared/telegram-send-media.helper.ts` + баррель
  `adapters/shared/index.ts`, оба адаптера импортируют через него.
- `uc-03`: `enqueue-download.use-case.test.ts` — четыре случая на фейковом `QueueRepository`, без SQLite.
- `doc-02`: `core.d2` сокращён до карты слоёв (9 узлов); Telegram-швы — в `core.infrastructure.telegram.d2`.
- Слои: `presentation/` вынесен на уровень `src/` (как в профиле web и в `xtc-toaster`); контракты
  telegram reply-refs/users перенесены в `application/repositories/` — иначе `presentation → infrastructure`.
  `telegram-resource-refs` остался в infrastructure: это собственный стор `telegram-channel-cache`,
  снаружи адаптера его никто не видит.
- Тексты: `application/localization/ru.localization.json` + `t.localization.ts` — их читают оба внешних
  слоя, поэтому они лежат в слое, куда оба смотрят внутрь.
- Имена: `db/app.db.ts`, `db/telegram.db.ts`, `db/utils/schema.util.ts`, `db/schema/*.schema.ts`,
  `workers/queue-poller.worker.ts`, `presentation/utils/extract-url.util.ts`.
- `redact.ts` слит в `logger.ts` (`registerSecret` / `redact` / `describeError`), `redact.test.ts` →
  `logger.test.ts`.
- Проверки: `bun run typecheck` зелёный, `bun test` — 79 pass / 0 fail, все три `.d2` компилируются.
- Логгер: порт `application/ports/logger.port.ts`, реализация `infrastructure/adapters/console-logger.adapter.ts`,
  `WorkerLog` слит в `Logger`. Redaction переехала в infrastructure и применяется на записи — адаптер логгера
  маскирует строки, `sqlite-error-log`/`sqlite-queue` — сохраняемый текст ошибки; `application` о секретах не знает.
  Тесты: `redact.helper.test.ts`, `console-logger.adapter.test.ts`, тест репозитория («секрет не доходит до БД»).
