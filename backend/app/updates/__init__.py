"""Is there a newer OpenDeX? — reads GitHub's release list, remembers the answer, tells the UI.

OpenDeX only INFORMS: it never downloads or installs an update. The Güncellemeler app shows what is new and opens the release page.

  version.py       parsing / ordering of version strings ("0.9.4", "v0.9.4-beta.1")
  github.py        the one HTTPS call, and the table that turns every way it can fail into a code the UI words
  install_kind.py  installed (MSI) / portable / development — only for the "Sürüm" line
  service.py       the schedule, the cache, the skipped version, the once-per-run announcement
"""
