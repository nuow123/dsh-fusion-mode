"""Replay the portable candidate through its official manager and native host entry. See candidate-guide.md."""
import runpy
from pathlib import Path
if __name__=='__main__':runpy.run_path(str(Path(__file__).resolve().with_name('candidate-matrix.py')),run_name='__main__')
