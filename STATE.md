# Текущее состояние

## Сейчас
2026-12-07: M0 документация готова; ID VN-GUIDE-LIBRARY утверждён и зарегистрирован в каноническом PROJECTS.md (реестр issue #6; refresh локальной проекции pending). M1 active HTML NO-GO, владелец одобрил data-only эксперимент D-009. В PR #1 реализован прототип data-only + локальный каталог (M2). Проверен Chromium 144 dom-only, memory provider; реальная долговечность IndexedDB и production CSP не подтверждены. [Отчёт](docs/DATA-ONLY-PROTOTYPE.md).

## Следующий шаг
Запустить real-origin тест tests/test_data_only.py в нормальной Chromium-среде/CI, проверить security и persistence, ревью PR #1. Не сливать без разрешения владельца. Далее M3/M4.

## Открыто
- Ограничение среды: file:// и HTTP localhost блокируются ERR_BLOCKED_BY_ADMINISTRATOR. DOM-only режим не подтверждает реальную долговечность IDB/production CSP. Физический Android недоступен.
- Прототип поддерживает schema v1 embedded JSON, не arbitrary HTML; HTML-only разделы, оригинальное оформление, JSON editor, поиск внутри гайда и импорт старых отметок не реализованы. Scroll/last guide resume, backup и PWA pending.
- GitHub Pages не настроен, реальный гайд не опубликован.
