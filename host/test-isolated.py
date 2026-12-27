"""Fresh synthetic official-manager candidate matrix. See tests/candidate-guide.md; never use a live profile."""
import runpy
from pathlib import Path
if __name__=='__main__':runpy.run_path(str(Path(__file__).resolve().parents[1]/'tests/candidate-matrix.py'),run_name='__main__')
