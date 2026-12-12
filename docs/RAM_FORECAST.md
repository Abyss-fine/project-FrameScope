# Влияние скорости оперативной памяти на игровой FPS

В форме FrameScope можно выбрать тип и **фактическую скорость** ОЗУ, например DDR4-3200 или DDR5-6000. Число после дефиса измеряется в МТ/с, то есть миллионах передач данных в секунду. Объём по-прежнему вводится отдельно в ГБ. Можно выбрать «Не знаю».

## Проверка 20 игр из подборки FrameScope

| Игра | Что показали найденные сравнения |
| --- | --- |
| Cyberpunk 2077 | На RTX 5090 с Ryzen 9 9900X переход с DDR5-4800 на DDR5-6000 в режиме RT Ultra почти не изменил средний FPS. В Phantom Liberty на Ryzen 7 7700X выигрыш от более быстрой DDR5 составил 9%, на 7800X3D — 4%. [PC Gamer][pcg] · [TechSpot][expo] |
| Control | Обзор PC Gamer сравнивает CPU и GPU. По нему нельзя выделить поправку для скорости памяти. [PC Gamer][control] |
| Red Dead Redemption 2 | На стенде Kingston в Full HD High измерили разницу в два средних FPS по диапазону DDR5-4800–7200. [Kingston][kingston] |
| Grand Theft Auto V Legacy | В сравнении BabelTechReviews более быстрая DDR5 помогала в зависимости от разрешения и настроек. Историческая серия, которую использует FrameScope, запускалась с DDR3. [BabelTechReviews][btr] · [Пилот GTA V Legacy](GTA_V_PILOT.md) |
| Hogwarts Legacy | На Ryzen 9 9900X и RTX 5090 в Full HD Ultra средний FPS вырос со 154 до 183 при переходе с DDR5-4800 на DDR5-6000. На том же CPU с RTX 3060 Ti выигрыш на высоком пресете составил один FPS. **Поправка подключена.** [PC Gamer][pcg] |
| Baldur’s Gate 3 | У TechSpot более быстрая DDR5 подняла средний FPS на 3% с Ryzen 7 7800X3D и на 20% с Ryzen 7 7700X. Этот разброс показывает, почему нужен учёт платформы. [TechSpot][expo] |
| Elden Ring | Сопоставимой серии для поправки к среднему FPS в ходе проверки не найдено. |
| Forza Horizon 5 | Игра есть в сравнении DDR4 и DDR5 на стенде Alder Lake. Для переноса нужен профиль с подходящими настройками и памятью. [BabelTechReviews][btr] |
| Counter-Strike 2 | На 9900X и RTX 5090 при Very High переход с DDR5-4800 на DDR5-6000 дал 363 → 392 FPS в Full HD. В QHD и 4K средняя разница около 1%. **Поправка подключена.** [PC Gamer][pcg] |
| The Witcher 3: Wild Hunt | В тесте со встроенной графикой Ryzen 5 2400G переход с DDR4-2400 на DDR4-3200 дал около 15%. Эти данные относятся к исходной версии на этой платформе. [Tom’s Hardware][igpu] |
| DOOM Eternal | Входит в сравнительные тесты DDR4 и DDR5. Серия привязана к Alder Lake и конкретным комплектам памяти. [TechSpot][alder] · [BabelTechReviews][btr] |
| Resident Evil 4 (2023) | На стенде с Core i9-14900K сравнение DDR4-4000 и DDR5-7200 дало около 9% в Full HD и QHD. Отличие уменьшилось в 4K. [TechSpot][ddr] |
| HELLDIVERS 2 | Есть рекомендации сообщества по стабильности и настройкам памяти. Сопоставимой серии среднего FPS для коэффициента не найдено. [Helldivers Wiki][helldivers] |
| Apex Legends | В тесте Kingston результаты большинства профилей памяти сгруппировались чуть ниже 144 FPS. Из этого диапазона нельзя оценить выигрыш при более высоком FPS. [Kingston][kingston] |
| Black Myth: Wukong | На RTX 5090 в тесте Cinematic различие среднего FPS между DDR5-4800 и DDR5-6000 составило до одного кадра. [PC Gamer][pcg] |
| Stardew Valley | Сопоставимой серии для поправки к среднему FPS в ходе проверки не найдено. |
| Hollow Knight | Сопоставимой серии для поправки к среднему FPS в ходе проверки не найдено. |
| Hades | Сопоставимой серии для поправки к среднему FPS в ходе проверки не найдено. |
| Sid Meier’s Civilization VI | Tom’s Hardware получил прирост FPS от быстрой DDR4 на встроенной графике Ryzen 5 2400G. Это отдельный сценарий, поскольку графика использует системную память. [Tom’s Hardware][igpu] |
| No Man’s Sky | Сопоставимой серии для поправки к среднему FPS в ходе проверки не найдено. |

## Как работает первая версия

Вычисляем коэффициент для конкретной игры, сборки и режима как отношение среднего FPS выбранного профиля к среднему FPS опорного профиля. Для Hogwarts Legacy на Ryzen 9 9900X, RTX 5090 и 32 ГБ в Full HD Ultra получается `154 ÷ 183 ≈ 0,842` для DDR5-4800. Для DDR5-6000 коэффициент равен 1. Для промежуточных DDR5-5200 и DDR5-5600 коэффициент меняется линейно между двумя замерами. Если в обзоре разница меньше 2%, берём коэффициент 1. Этот порог выбран для первой версии как защита от переноса малых различий между прогонами. [Исходные тесты PC Gamer][pcg]

Коэффициент умножается на FPS теста с DDR5-6000. Мы выбрали этот FPS в качестве точки отсчёта, поскольку у общих оценок из каталога скорость памяти неизвестна. Поправка доступна для указанных в тестах комбинаций Ryzen 9 9900X, RTX 5090 или RTX 3060 Ti, 32 ГБ, пресета и разрешения под Windows, без RT, апскейлинга и генерации кадров. Для CS2 верхний пресет FrameScope соответствует Very High из обзора. Обзор менял скорость вместе с задержками памяти. Эти значения характеризуют два профиля целиком.

Если подходящей пары для выбранной конфигурации нет, применяется обычный прогноз с подписью «Скорость памяти не учтена». Если есть совпавший опубликованный замер в базе, сайт показывает его FPS. Поправка моделирует только средний FPS. Данные и ссылка для проверки находятся в [списке опорных тестов](../src/data/ram-reference-tests.js).

[pcg]: https://www.pcgamer.com/hardware/memory/rampocalypse-be-damned-ive-tested-a-range-of-games-to-see-if-slow-ddr5-will-ruin-my-gaming-experience/
[expo]: https://www.techspot.com/review/2866-ddr5-ram-stock-vs-xmp-expo/
[alder]: https://www.techspot.com/review/2387-ddr4-vs-ddr5/
[ddr]: https://www.techspot.com/review/2777-ddr5-vs-ddr4-gaming/
[control]: https://www.pcgamer.com/control-system-requirements-settings-benchmarks-and-performance-analysis/
[kingston]: https://www.kingston.com/en/blog/gaming/overclocking-ram-more-fps
[btr]: https://babeltechreviews.com/delta-ddr5-6400mhz-review/
[igpu]: https://www.tomshardware.com/reviews/raven-ridge-memory-scaling-benchmarks,5489.html
[helldivers]: https://helldivers.wiki.gg/wiki/User_Settings_Config_FPS_Optimization
