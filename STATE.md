# Текущее состояние

## Сейчас
2026-12-07: M0 документация готова; Project ID VN-GUIDE-LIBRARY утверждён владельцем и зарегистрирован в каноническом PROJECTS.md (projects-registry issue #6; refresh локальной проекции pending). M1: частичный браузерный capability probe, **NO-GO для active imported HTML**. [Отчёт](docs/M1-PROBE.md). Реального приложения, CI и Pages deployment пока нет.

## Следующий шаг
Согласовать альтернативу D-004: data-only adapter для существующего HTML с embedded JSON; затем завершить M1 acceptance с пересмотренной спецификацией. M2 не начинать до принятого решения. Если вместо этого продолжать активный viewer, потребуется полноценное тестирование privacy/security в среде с доступным HTTP.

## Открыто
- Chromium 144.0.7559.96: opaque iframe native storage и parent DOM блокируются, минимальный Storage shim работает; self-navigation разрешена. HTTP в среде заблокирован администратором, поэтому egress и полноценную IDB durability не проверяли.
- Извлечение embedded JSON без исполнения скриптов подтверждено на synthetic fixture и частном образце локально; сам образец не опубликован. Data-only renderer не реализован.
- Физический Android недоступен. Политика Pages deployment отложена до M4.
