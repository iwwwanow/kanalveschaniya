import type { Resource } from "../../domain";

// Найти/сохранить трек в конкретном backend'е кэша. Не репозиторий — save() делегирует
// внешнему механизму хранения (аплоад в канал, копирование на диск), а не просто пишет
// CRUD-запись. Может быть несколько реализаций одновременно (application держит массив
// ResourceStorePort[] и фанаутит find/save по всем) — см. docs/diary/2026-08-23_infra-restructure-plan.md,
// секция "Ревизия — 2026-08-24".
export interface ResourceStorePort {
  // Короткое имя бэкенда для логов (какой именно стор сохраняет/падает) — см.
  // download-job.use-case.ts / deliver-job.use-case.ts, где каждый save()/deliver() логируется отдельно.
  readonly name: string;
  find(resourceId: string): Promise<Resource | null>;
  // jobId — opaque, как у deliver: даёт реализации контекст запроса (например Telegram-кэш
  // прикладывает к файлу исходное сообщение пользователя); большинству сторов не нужен.
  save(resource: Resource, filePath: string, jobId: number): Promise<void>;
}

// Архив, который умеет отдать сохранённый файл обратно (fs). Дедуп по нему: при повторном
// запросе ресурс не скачивается заново, а уходит пользователю из архива (сам файл — путь
// на диске, доставка идёт через NotifierPort). Файл архива приложение не удаляет.
export interface ResourceArchivePort extends ResourceStorePort {
  findFile(resourceId: string): Promise<{ resource: Resource; filePath: string } | null>;
}
