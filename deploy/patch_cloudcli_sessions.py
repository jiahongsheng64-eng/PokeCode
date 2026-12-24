"""CLI entry point; the packaged patch implementation has one canonical source."""
from pathlib import Path
import sys
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'tools/desktop-api'))
from cli_session_patch import main

if __name__=='__main__':main()
