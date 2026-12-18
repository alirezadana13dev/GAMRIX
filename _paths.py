"""Shared locations for the browser tests (flat layout: everything sits next to this file).
   server.js   the realtime server (run `npm ci` first)
   index.html  the self-contained game, served statically by the tests
   results/    where the tests write their result files
"""
import os
ROOT=os.path.abspath(os.path.dirname(__file__))
SERVER=os.path.join(ROOT,'server.js')
FRONTEND=ROOT
RESULTS=os.path.join(ROOT,'results')
os.makedirs(RESULTS,exist_ok=True)
