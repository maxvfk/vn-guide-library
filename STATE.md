# Текущее состояние

## Сейчас — M3

2026-12-07: владелец одобрил merge PR #1 и переход к M3. M1/M2 приняты по итогам real-origin тестов, CI и независимого ревью. Squash merge: [c92fa92](https://github.com/maxvfk/vn-guide-library/commit/c92fa92c2a389da803f7c312115d05f43b0c1869). Reviewed head: `c84781ac07371fbb87ac550ee60e021bc9fae039`.

- [CI run 47708235556](https://github.com/maxvfk/vn-guide-library/actions/runs/47708235556): success, 6/6 групп.
- [Remediation Codex](https://github.com/maxvfk/vn-guide-library/pull/1#issuecomment-7465892893).
- [Повторное ревью Neon](https://github.com/maxvfk/vn-guide-library/pull/1#issuecomment-7466235151): READY TO MERGE, все 10 P1/P2 закрыты, новых P0/P1/P2 нет; независимые тесты реального IndexedDB и атомарного отката миграции пройдены.
- M1/M2: data-only, ES modules, IndexedDB v2 с раздельными payload/state, очередь сохранения и проверенная миграция. Реальные гайды не публиковались.

## Следующий шаг

M3 разрешён. Выполнить критерии A–G в [TASKS.md](TASKS.md) в отдельном PR от актуального main: PWA shell, SW/offline/update, active guide и позиция, поиск внутри гайда, persistent storage, оставшиеся P3. Не переходить к M4 и не публиковать приложение без отдельного разрешения.

## Открыто

- Smoke-test актуального рендерера на приватных schema v1 файлах владельца, особенно строгие ID. Полная совместимость частной библиотеки не доказана; проверка локально, без публикации.
- Физический Android и standalone PWA — релизный gate M4; системные диалоги/popup, квоты и eviction пока не проверены.
- P3-B (устаревший overview/catалог при межвкладочных изменениях) и P3-C (Actions Node 20) — M3. P3-A (ID) — smoke-test.
- Семантические изменения существующих ключей прогресса проверяет пользователь. Несовместимое обновление отклоняется до backup.
- Backup и legacy progress import — M4; HTML-only разделы и JSON editor вне MVP.
- Общий origin GitHub Pages сохраняет общие границы доступа и квоты. Локальная проекция глобального реестра требует refresh при доступе (issue #6).
