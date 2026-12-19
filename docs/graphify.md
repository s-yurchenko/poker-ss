# Граф зависимостей кода

[Graphify](https://github.com/Graphify-Labs/graphify) помогает найти вызывающий код и оценить последствия правки. Найденные связи проверяем по исходникам и тестам.

## Установка для Codex в Windows

Для новой установки в PowerShell укажите путь к Python, если он отличается. Команды предполагают, что `$HOME\.local\bin` уже есть в `PATH`. Установка проверена с Python 3.14.

```powershell
$python = "$HOME\AppData\Local\Python\pythoncore-3.14-64\python.exe"
$venv = "$HOME\.local\share\graphify"
& $python -m venv $venv
& "$venv\Scripts\python.exe" -m pip install "graphifyy==0.9.131"
& "$venv\Scripts\python.exe" -m pip check
[System.IO.File]::Copy("$venv\Scripts\graphify.exe", "$HOME\.local\bin\graphify.exe", $false)
graphify --version
graphify install --platform codex
```

Команда `graphify` использует Python из этого окружения. Навык Codex устанавливается в `$HOME\.codex\skills\graphify`.

## Построение и проверка

Когда в репозитории есть исходники, запустите `graphify update .` из его корня. Эта команда локально создаёт `graphify-out/graph.json`. Повторяйте её перед анализом и после правок, чтобы обновить граф по изменённым файлам.

Для проверки выберите функцию с известным местом вызова. Подставьте её имя вместо `NAME` и сопоставьте результат с файлом и строкой вызова.

```powershell
graphify query "NAME"
graphify callers NAME
```

Для прототипа подойдёт `graphify callers control`. Сопоставьте результат с `rg -n 'control\(' prototype`. Скрипты подключаются через HTML, поэтому граф может пропускать вызовы между файлами. Каталог `graphify-out/` содержит локальные результаты анализа и исключён из Git.
