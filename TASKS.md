# План работ

| Этап | Status | Результат |
|---|---|---|
| M0 | done | Требования, архитектура, ограничения, план, runtime в GitHub; регистрация отдельным handoff |
| M1 | blocked | Частичный [probe](docs/M1-PROBE.md); NO-GO active HTML, требуется согласование альтернативы |
| M2 | todo | Локальная библиотека, импорт/обновление, viewer integration; зависит от M1 |
| M3 | todo | PWA, offline, восстановление сессии |
| M4 | todo | Backup, end-to-end тесты, публикация, приёмка Android |

## M1 — следующий этап
Scope: минимальная оболочка, sandboxed viewer, versioned bridge, IndexedDB state, синтетический guide fixture и тесты. Без полноценной библиотеки/деплоя. Отдельный PR. Не использовать реальный HTML в Git/CI.

Критерии:
- M1-A: импортируемый JS работает в opaque-origin iframe, не читает/меняет parent DOM, host storage, данные иных гайдов и не регистрирует host SW.
- M1-B: inline JS с синхронным localStorage API читает начальный снимок, отмечает checkbox; после подтверждённой IDB-записи и перезагрузки отметка сохраняется, другой guide ID независим. Ошибка записи видима. Проверить stale messages и конфликт revision.
- M1-C: сохранить и восстановить route/section, scroll и spoiler preference для синтетического совместимого шаблона. Не требовать ручного редактирования импортируемого файла.
- M1-D: hostile fixtures проверяют parent escape, bridge spoofing, сетевые запросы, навигацию, popups, внешние ресурсы. Явно описать оставшиеся каналы и условия доверия. Если privacy/security требования не подтверждены — NO-GO, не обходить.
- M1-E: проверить поддерживаемые confirm, import/export и external links или зафиксировать честную границу совместимости и план безопасной замены. Синтетический fixture покрывает API и структуру.
- M1-F: воспроизводимые тесты Chromium (например Playwright), результаты и ограничения; ручная проверка физического Android отдельно. ADR: какой viewer подходит для MVP и почему; открытые вопросы и статус GO/NO-GO/условный.

## M2
CRUD, multi-file import, search/sort/rename/delete, title escaping, стабильный ID и hash, duplicate handling, обновление с сохранением state при совпадении identity и предупреждение при несовместимости. Не терять старую версию при ошибке. Acceptance: синтетические A/B guides независимы, обновление A не меняет B, удаление требует подтверждения.

## M3
Manifest, icons, SW scope/path, offline-ready, lifecycle, session restore. Acceptance: после первой online загрузки offline reload + cold start, отсутствие исходного файла не мешает. Обновление app shell сохраняет IDB; ошибки хранилища не скрыты.

## M4
Versioned backup, конфликт/повреждённый архив, import round-trip, security regression, CI, Pages deployment по согласованию, физический Android Chrome (установка, offline, завершение процесса, повторный запуск, позиция, прогресс). Desktop smoke test. Не отмечать Android done без ручного подтверждения.

## Будущее
GitHubGuideProvider (только явно предназначенные для публикации гайды), другие источники, синхронизация прогресса — отдельные задачи после MVP.
