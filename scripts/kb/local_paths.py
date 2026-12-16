"""解析工作区，要求派生产物留在 Git 工作区外或排除跟踪的目录。"""
import subprocess
from pathlib import Path


def require_local(path: Path) -> Path:
    path = path.resolve()
    existing = next(p for p in (path, *path.parents) if p.is_dir())
    repo = subprocess.run(
        ["git", "-C", str(existing), "rev-parse", "--show-toplevel"],
        text=True, capture_output=True,
    )
    if repo.returncode != 0:
        if "not a git repository" not in repo.stderr:
            raise ValueError(f"无法确认输出目录的 Git 边界：{path}")
        return path
    root = Path(repo.stdout.strip())
    key = str(path.relative_to(root))
    tracked = subprocess.run(
        ["git", "-C", str(root), "ls-files", "-z", "--", key],
        text=True, capture_output=True, check=True,
    )
    ignored = subprocess.run(
        ["git", "-C", str(root), "check-ignore", "-q", "--", key],
        capture_output=True,
    )
    if tracked.stdout or ignored.returncode != 0:
        raise ValueError(f"输出目录必须位于 Git 仓库外或被 Git 忽略：{path}")
    return path
