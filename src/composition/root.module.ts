import { Telegraf } from "telegraf";
import type { AppConfig } from "../config";
import { assertTextsValid } from "../application";
import { registerPattern, registerSecret, TELEGRAM_TOKEN_PATTERN, telegramTokenReplacement } from "../infrastructure";
import { buildApplication, type ApplicationModule } from "./application.module";
import { buildInfrastructure, type InfrastructureModule } from "./infrastructure.module";
import { buildPresentation, type PresentationModule } from "./presentation.module";

// The root assembly: infra → application → presentation. The Telegraf client is an edge choice,
// so it is created here, not in a layer (arch-bnd-05).
export interface App {
  infra: InfrastructureModule;
  application: ApplicationModule;
  presentation: PresentationModule;
}

export function composeApp(config: AppConfig): App {
  // Before anything can log: the token must never reach stdout/stderr or the databases.
  registerSecret(config.botToken);
  registerPattern(TELEGRAM_TOKEN_PATTERN, telegramTokenReplacement);

  // Fail on boot (not mid-reply) if ru.localization.json was edited into an invalid state.
  assertTextsValid();

  const bot = new Telegraf(config.botToken);
  const infra = buildInfrastructure(config, bot);
  const application = buildApplication(infra, config);
  const presentation = buildPresentation(infra, application, config, bot);
  return { infra, application, presentation };
}
