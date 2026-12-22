// THE PAUSE CONFORMANCE TABLE - Another system's Pause written down as data (docs/DATA_API.md
// "Pause"; data-sources C5, AC-7).
//
// Pause is the database's alone (supabase/migrations/0100_data_api_pause.sql): `/patch` merges into
// the tree and skips the resolve-diff-append, `/update` is held per graphic, operator presses and the
// server tick still air, and Resume sends exactly the final values once. So the cases are answered by
// the real plpgsql bodies. Each migration embeds the cases it runs on throwaway productions.
// scripts/data-pause.test.mjs checks the first cases against 0100, then those added by 0152
// (lists while paused, #3648), 0154 (list add/remove, #3662), 0163 (a repeated list leaf, #3663)
// and 0165 (feed-deleted branches, #3677), whose literal equals the whole table.
//
// Steps: `patch` (/patch with the data key), `update` (/update: one graphic's field values), `press`
// (an operator press), `list` (a hosted page's list press, `path` with `add` or `remove`, or a
// batch of them as `presses`), `leaf` (a hosted leaf press with an optional retry ID), `sheet`
// (the server tick), `owner` (the owner's Data view), `owner-leaf` (addressed owner writes), `pause`,
// `resume`, and `data` (the tree operators read at that moment must be `expect`: while paused,
// what is on air). `restore` uses the operator's exact path and the database's deletion token
// (`choices` can pin the available paths). `restore-stale` tries the last token again after a later deletion.
// `rows` are the update rows the case appends, in order, as {graphic, src, data}; `data_after` is the
// final tree.

/** @type {{name: string, bindings: Record<string, Record<string, string>>, data: object, steps: object[], rows: object[], data_after: object}[]} */
export const PAUSE_CONFORMANCE = [
  {
    "name": "a paused patch keeps the tree and writes no row; Resume sends the final value once",
    "bindings": {
      "Bug": {
        "f0": "api.bug.score"
      }
    },
    "data": {
      "api": {
        "bug": {
          "score": 1
        }
      }
    },
    "steps": [
      {
        "op": "pause"
      },
      {
        "op": "patch",
        "patch": {
          "api": {
            "bug": {
              "score": 2
            }
          }
        }
      },
      {
        "op": "patch",
        "patch": {
          "api": {
            "bug": {
              "score": 3
            }
          }
        }
      },
      {
        "op": "resume"
      }
    ],
    "rows": [
      {
        "graphic": "Bug",
        "src": "api",
        "data": {
          "f0": "3"
        }
      }
    ],
    "data_after": {
      "api": {
        "bug": {
          "score": 3
        }
      }
    }
  },
  {
    "name": "an operator press airs at once while paused and is not sent again by Resume",
    "bindings": {
      "Bug": {
        "f0": "api.bug.score",
        "f1": "show.title"
      }
    },
    "data": {
      "api": {
        "bug": {
          "score": 1
        }
      },
      "show": {
        "title": "A"
      }
    },
    "steps": [
      {
        "op": "pause"
      },
      {
        "op": "patch",
        "patch": {
          "api": {
            "bug": {
              "score": 2
            }
          }
        }
      },
      {
        "op": "press",
        "patch": {
          "show": {
            "title": "B"
          }
        }
      },
      {
        "op": "resume"
      }
    ],
    "rows": [
      {
        "graphic": "Bug",
        "src": "operator",
        "data": {
          "f1": "B"
        }
      },
      {
        "graphic": "Bug",
        "src": "api",
        "data": {
          "f0": "2"
        }
      }
    ],
    "data_after": {
      "api": {
        "bug": {
          "score": 2
        }
      },
      "show": {
        "title": "B"
      }
    }
  },
  {
    "name": "a press on a path the API holds wins and Resume sends nothing for it",
    "bindings": {
      "Bug": {
        "f0": "api.bug.score"
      }
    },
    "data": {
      "api": {
        "bug": {
          "score": 1
        }
      }
    },
    "steps": [
      {
        "op": "pause"
      },
      {
        "op": "patch",
        "patch": {
          "api": {
            "bug": {
              "score": 2
            }
          }
        }
      },
      {
        "op": "press",
        "patch": {
          "api": {
            "bug": {
              "score": 5
            }
          }
        }
      },
      {
        "op": "resume"
      }
    ],
    "rows": [
      {
        "graphic": "Bug",
        "src": "operator",
        "data": {
          "f0": "5"
        }
      }
    ],
    "data_after": {
      "api": {
        "bug": {
          "score": 5
        }
      }
    }
  },
  {
    "name": "a press of the value the API holds still airs, because air is the paused tree",
    "bindings": {
      "Bug": {
        "f0": "api.bug.score"
      }
    },
    "data": {
      "api": {
        "bug": {
          "score": 1
        }
      }
    },
    "steps": [
      {
        "op": "pause"
      },
      {
        "op": "patch",
        "patch": {
          "api": {
            "bug": {
              "score": 3
            }
          }
        }
      },
      {
        "op": "sheet",
        "patch": {
          "api": {
            "bug": {
              "score": 3
            }
          }
        }
      },
      {
        "op": "resume"
      }
    ],
    "rows": [
      {
        "graphic": "Bug",
        "src": "sheet",
        "data": {
          "f0": "3"
        }
      }
    ],
    "data_after": {
      "api": {
        "bug": {
          "score": 3
        }
      }
    }
  },
  {
    "name": "a null while paused deletes the path and Resume sends nothing for it, as an unpaused null",
    "bindings": {
      "Bug": {
        "f0": "api.bug.score",
        "f1": "api.bug.name"
      }
    },
    "data": {
      "api": {
        "bug": {
          "score": 1,
          "name": "A"
        }
      }
    },
    "steps": [
      {
        "op": "pause"
      },
      {
        "op": "patch",
        "patch": {
          "api": {
            "bug": {
              "score": 2,
              "name": "B"
            }
          }
        }
      },
      {
        "op": "patch",
        "patch": {
          "api": {
            "bug": {
              "score": null
            }
          }
        }
      },
      {
        "op": "resume"
      }
    ],
    "rows": [
      {
        "graphic": "Bug",
        "src": "api",
        "data": {
          "f1": "B"
        }
      }
    ],
    "data_after": {
      "api": {
        "bug": {
          "name": "B"
        }
      }
    }
  },
  {
    "name": "a value sent after a null while paused is the final value",
    "bindings": {
      "Bug": {
        "f0": "api.bug.score"
      }
    },
    "data": {
      "api": {
        "bug": {
          "score": 1
        }
      }
    },
    "steps": [
      {
        "op": "pause"
      },
      {
        "op": "patch",
        "patch": {
          "api": {
            "bug": {
              "score": null
            }
          }
        }
      },
      {
        "op": "patch",
        "patch": {
          "api": {
            "bug": {
              "score": 4
            }
          }
        }
      },
      {
        "op": "resume"
      }
    ],
    "rows": [
      {
        "graphic": "Bug",
        "src": "api",
        "data": {
          "f0": "4"
        }
      }
    ],
    "data_after": {
      "api": {
        "bug": {
          "score": 4
        }
      }
    }
  },
  {
    "name": "Resume after an unchanged value sends nothing",
    "bindings": {
      "Bug": {
        "f0": "api.bug.score"
      }
    },
    "data": {
      "api": {
        "bug": {
          "score": 1
        }
      }
    },
    "steps": [
      {
        "op": "pause"
      },
      {
        "op": "patch",
        "patch": {
          "api": {
            "bug": {
              "score": 2
            }
          }
        }
      },
      {
        "op": "patch",
        "patch": {
          "api": {
            "bug": {
              "score": 1
            }
          }
        }
      },
      {
        "op": "resume"
      }
    ],
    "rows": [],
    "data_after": {
      "api": {
        "bug": {
          "score": 1
        }
      }
    }
  },
  {
    "name": "an /update while paused is held newest per field and sent after the diff, one row per graphic",
    "bindings": {
      "Bug": {
        "f0": "api.bug.score"
      }
    },
    "data": {
      "api": {
        "bug": {
          "score": 1
        }
      }
    },
    "steps": [
      {
        "op": "pause"
      },
      {
        "op": "update",
        "graphic": "Card",
        "data": {
          "f0": "a",
          "f1": "b"
        }
      },
      {
        "op": "update",
        "graphic": "Card",
        "data": {
          "f0": "c"
        }
      },
      {
        "op": "patch",
        "patch": {
          "api": {
            "bug": {
              "score": 2
            }
          }
        }
      },
      {
        "op": "resume"
      }
    ],
    "rows": [
      {
        "graphic": "Bug",
        "src": "api",
        "data": {
          "f0": "2"
        }
      },
      {
        "graphic": "Card",
        "src": "api",
        "data": {
          "f0": "c",
          "f1": "b"
        }
      }
    ],
    "data_after": {
      "api": {
        "bug": {
          "score": 2
        }
      }
    }
  },
  {
    "name": "a held /update to a bound field is laid over the diff in the same row",
    "bindings": {
      "Bug": {
        "f0": "api.bug.score",
        "f1": "api.bug.name"
      }
    },
    "data": {
      "api": {
        "bug": {
          "score": 1,
          "name": "A"
        }
      }
    },
    "steps": [
      {
        "op": "pause"
      },
      {
        "op": "patch",
        "patch": {
          "api": {
            "bug": {
              "score": 2,
              "name": "B"
            }
          }
        }
      },
      {
        "op": "update",
        "graphic": "Bug",
        "data": {
          "f0": "9"
        }
      },
      {
        "op": "resume"
      }
    ],
    "rows": [
      {
        "graphic": "Bug",
        "src": "api",
        "data": {
          "f0": "9",
          "f1": "B"
        }
      }
    ],
    "data_after": {
      "api": {
        "bug": {
          "score": 2,
          "name": "B"
        }
      }
    }
  },
  {
    "name": "pausing twice holds once, and a second Resume sends nothing more",
    "bindings": {
      "Bug": {
        "f0": "api.bug.score"
      }
    },
    "data": {
      "api": {
        "bug": {
          "score": 1
        }
      }
    },
    "steps": [
      {
        "op": "resume"
      },
      {
        "op": "pause"
      },
      {
        "op": "patch",
        "patch": {
          "api": {
            "bug": {
              "score": 2
            }
          }
        }
      },
      {
        "op": "pause"
      },
      {
        "op": "resume"
      },
      {
        "op": "resume"
      }
    ],
    "rows": [
      {
        "graphic": "Bug",
        "src": "api",
        "data": {
          "f0": "2"
        }
      }
    ],
    "data_after": {
      "api": {
        "bug": {
          "score": 2
        }
      }
    }
  },
  {
    "name": "unpaused, a patch and an /update air at once as before",
    "bindings": {
      "Bug": {
        "f0": "api.bug.score"
      }
    },
    "data": {
      "api": {
        "bug": {
          "score": 1
        }
      }
    },
    "steps": [
      {
        "op": "patch",
        "patch": {
          "api": {
            "bug": {
              "score": 2
            }
          }
        }
      },
      {
        "op": "update",
        "graphic": "Card",
        "data": {
          "f0": "x"
        }
      }
    ],
    "rows": [
      {
        "graphic": "Bug",
        "src": "api",
        "data": {
          "f0": "2"
        }
      },
      {
        "graphic": "Card",
        "src": "api",
        "data": {
          "f0": "x"
        }
      }
    ],
    "data_after": {
      "api": {
        "bug": {
          "score": 2
        }
      }
    }
  },
  {
    "name": "while paused, operators read the on-air tree; Resume makes the API's tree the tree",
    "bindings": {
      "Bug": {
        "f0": "api.bug.score"
      }
    },
    "data": {
      "api": {
        "bug": {
          "score": 1
        }
      }
    },
    "steps": [
      {
        "op": "pause"
      },
      {
        "op": "patch",
        "patch": {
          "api": {
            "bug": {
              "score": 2
            }
          }
        }
      },
      {
        "op": "data",
        "expect": {
          "api": {
            "bug": {
              "score": 1
            }
          }
        }
      },
      {
        "op": "resume"
      },
      {
        "op": "data",
        "expect": {
          "api": {
            "bug": {
              "score": 2
            }
          }
        }
      }
    ],
    "rows": [
      {
        "graphic": "Bug",
        "src": "api",
        "data": {
          "f0": "2"
        }
      }
    ],
    "data_after": {
      "api": {
        "bug": {
          "score": 2
        }
      }
    }
  },
  {
    "name": "a press after a held /update supersedes it",
    "bindings": {
      "Bug": {
        "f0": "api.bug.score"
      }
    },
    "data": {
      "api": {
        "bug": {
          "score": 1
        }
      }
    },
    "steps": [
      {
        "op": "pause"
      },
      {
        "op": "update",
        "graphic": "Bug",
        "data": {
          "f0": "9"
        }
      },
      {
        "op": "press",
        "patch": {
          "api": {
            "bug": {
              "score": 5
            }
          }
        }
      },
      {
        "op": "resume"
      }
    ],
    "rows": [
      {
        "graphic": "Bug",
        "src": "operator",
        "data": {
          "f0": "5"
        }
      }
    ],
    "data_after": {
      "api": {
        "bug": {
          "score": 5
        }
      }
    }
  },
  {
    "name": "a /patch after a held /update moves the field, so the patch's value is final",
    "bindings": {
      "Bug": {
        "f0": "api.bug.score"
      }
    },
    "data": {
      "api": {
        "bug": {
          "score": 1
        }
      }
    },
    "steps": [
      {
        "op": "pause"
      },
      {
        "op": "update",
        "graphic": "Bug",
        "data": {
          "f0": "9"
        }
      },
      {
        "op": "patch",
        "patch": {
          "api": {
            "bug": {
              "score": 2
            }
          }
        }
      },
      {
        "op": "resume"
      }
    ],
    "rows": [
      {
        "graphic": "Bug",
        "src": "api",
        "data": {
          "f0": "2"
        }
      }
    ],
    "data_after": {
      "api": {
        "bug": {
          "score": 2
        }
      }
    }
  },
  {
    "name": "a value the API sends after a press is the final value",
    "bindings": {
      "Bug": {
        "f0": "api.bug.score"
      }
    },
    "data": {
      "api": {
        "bug": {
          "score": 1
        }
      }
    },
    "steps": [
      {
        "op": "pause"
      },
      {
        "op": "press",
        "patch": {
          "api": {
            "bug": {
              "score": 5
            }
          }
        }
      },
      {
        "op": "patch",
        "patch": {
          "api": {
            "bug": {
              "score": 3
            }
          }
        }
      },
      {
        "op": "resume"
      }
    ],
    "rows": [
      {
        "graphic": "Bug",
        "src": "operator",
        "data": {
          "f0": "5"
        }
      },
      {
        "graphic": "Bug",
        "src": "api",
        "data": {
          "f0": "3"
        }
      }
    ],
    "data_after": {
      "api": {
        "bug": {
          "score": 3
        }
      }
    }
  },
  {
    "name": "the owner's Data view airs while paused and is not a receipt",
    "bindings": {
      "Bug": {
        "f0": "api.bug.score"
      }
    },
    "data": {
      "api": {
        "bug": {
          "score": 1
        }
      }
    },
    "steps": [
      {
        "op": "pause"
      },
      {
        "op": "owner",
        "patch": {
          "api": {
            "bug": {
              "score": 4
            }
          }
        }
      },
      {
        "op": "resume"
      }
    ],
    "rows": [
      {
        "graphic": "Bug",
        "src": "operator",
        "data": {
          "f0": "4"
        }
      }
    ],
    "data_after": {
      "api": {
        "bug": {
          "score": 4
        }
      }
    }
  },
  {
    "name": "a press of the value air already shows, after a held /update, still wins",
    "bindings": {
      "Bug": {
        "f0": "api.bug.score"
      }
    },
    "data": {
      "api": {
        "bug": {
          "score": 1
        }
      }
    },
    "steps": [
      {
        "op": "pause"
      },
      {
        "op": "patch",
        "patch": {
          "api": {
            "bug": {
              "score": 2
            }
          }
        }
      },
      {
        "op": "update",
        "graphic": "Bug",
        "data": {
          "f0": "9"
        }
      },
      {
        "op": "press",
        "patch": {
          "api": {
            "bug": {
              "score": 1
            }
          }
        }
      },
      {
        "op": "resume"
      }
    ],
    "rows": [],
    "data_after": {
      "api": {
        "bug": {
          "score": 1
        }
      }
    }
  },
  {
    "name": "a null after a held /update deletes the path, so the held value is dropped and the field keeps what it showed",
    "bindings": {
      "Bug": {
        "f0": "api.bug.score"
      }
    },
    "data": {
      "api": {
        "bug": {
          "score": 1
        }
      }
    },
    "steps": [
      {
        "op": "pause"
      },
      {
        "op": "update",
        "graphic": "Bug",
        "data": {
          "f0": "9"
        }
      },
      {
        "op": "patch",
        "patch": {
          "api": {
            "bug": {
              "score": null
            }
          }
        }
      },
      {
        "op": "resume"
      }
    ],
    "rows": [],
    "data_after": {
      "api": {
        "bug": {}
      }
    }
  },
  {
    "name": "a later /patch that repeats the tree's value still supersedes a held /update",
    "bindings": {
      "Bug": {
        "f0": "api.bug.score"
      }
    },
    "data": {
      "api": {
        "bug": {
          "score": 1
        }
      }
    },
    "steps": [
      {
        "op": "pause"
      },
      {
        "op": "update",
        "graphic": "Bug",
        "data": {
          "f0": "9"
        }
      },
      {
        "op": "patch",
        "patch": {
          "api": {
            "bug": {
              "score": 1
            }
          }
        }
      },
      {
        "op": "resume"
      }
    ],
    "rows": [],
    "data_after": {
      "api": {
        "bug": {
          "score": 1
        }
      }
    }
  },
  {
    "name": "a null that deletes a whole branch supersedes a held /update for a field under it",
    "bindings": {
      "Bug": {
        "f0": "api.bug.score"
      }
    },
    "data": {
      "api": {
        "bug": {
          "score": 1
        }
      }
    },
    "steps": [
      {
        "op": "pause"
      },
      {
        "op": "update",
        "graphic": "Bug",
        "data": {
          "f0": "9"
        }
      },
      {
        "op": "patch",
        "patch": {
          "api": {
            "bug": null
          }
        }
      },
      {
        "op": "resume"
      }
    ],
    "rows": [],
    "data_after": {
      "api": {}
    }
  },
  {
    "name": "a press on one list row while paused keeps the API's value in another row",
    "bindings": {
      "Grid": {
        "f0": "drivers.0.gap",
        "f2": "drivers.2.gap"
      }
    },
    "data": {
      "drivers": [
        {
          "gap": 1
        },
        {
          "gap": 2
        },
        {
          "gap": 3
        }
      ]
    },
    "steps": [
      {
        "op": "pause"
      },
      {
        "op": "patch",
        "patch": {
          "drivers": [
            {
              "gap": 1
            },
            {
              "gap": 2
            },
            {
              "gap": 9
            }
          ]
        }
      },
      {
        "op": "press",
        "patch": {
          "drivers": [
            {
              "gap": 5
            },
            {
              "gap": 2
            },
            {
              "gap": 3
            }
          ]
        }
      },
      {
        "op": "resume"
      }
    ],
    "rows": [
      {
        "graphic": "Grid",
        "src": "operator",
        "data": {
          "f0": "5"
        }
      },
      {
        "graphic": "Grid",
        "src": "api",
        "data": {
          "f2": "9"
        }
      }
    ],
    "data_after": {
      "drivers": [
        {
          "gap": 5
        },
        {
          "gap": 2
        },
        {
          "gap": 9
        }
      ]
    }
  },
  {
    "name": "the owner's edit of one list row while paused keeps a held /update for another row",
    "bindings": {
      "Grid": {
        "f0": "drivers.0.gap",
        "f2": "drivers.2.gap"
      }
    },
    "data": {
      "drivers": [
        {
          "gap": 1
        },
        {
          "gap": 2
        },
        {
          "gap": 3
        }
      ]
    },
    "steps": [
      {
        "op": "pause"
      },
      {
        "op": "update",
        "graphic": "Grid",
        "data": {
          "f2": "x"
        }
      },
      {
        "op": "owner",
        "patch": {
          "drivers": [
            {
              "gap": 5
            },
            {
              "gap": 2
            },
            {
              "gap": 3
            }
          ]
        }
      },
      {
        "op": "resume"
      }
    ],
    "rows": [
      {
        "graphic": "Grid",
        "src": "operator",
        "data": {
          "f0": "5"
        }
      },
      {
        "graphic": "Grid",
        "src": "api",
        "data": {
          "f2": "x"
        }
      }
    ],
    "data_after": {
      "drivers": [
        {
          "gap": 5
        },
        {
          "gap": 2
        },
        {
          "gap": 3
        }
      ]
    }
  },
  {
    "name": "a list the API removed while paused stays removed after a press on one of its rows",
    "bindings": {
      "Grid": {
        "f0": "drivers.0.gap",
        "f2": "drivers.2.gap"
      }
    },
    "data": {
      "drivers": [
        {
          "gap": 1
        },
        {
          "gap": 2
        },
        {
          "gap": 3
        }
      ]
    },
    "steps": [
      {
        "op": "pause"
      },
      {
        "op": "patch",
        "patch": {
          "drivers": null
        }
      },
      {
        "op": "sheet",
        "patch": {
          "drivers": [
            {
              "gap": 5
            },
            {
              "gap": 2
            },
            {
              "gap": 3
            }
          ]
        }
      },
      {
        "op": "resume"
      }
    ],
    "rows": [
      {
        "graphic": "Grid",
        "src": "sheet",
        "data": {
          "f0": "5"
        }
      }
    ],
    "data_after": {}
  },
  {
    "name": "a list bound as one field is written whole while paused, never mixed with the API's",
    "bindings": {
      "Tick": {
        "f0": "lines"
      }
    },
    "data": {
      "lines": [
        "a",
        "b",
        "c"
      ]
    },
    "steps": [
      {
        "op": "pause"
      },
      {
        "op": "patch",
        "patch": {
          "lines": [
            "x",
            "y",
            "z"
          ]
        }
      },
      {
        "op": "press",
        "patch": {
          "lines": [
            "a",
            "B",
            "c"
          ]
        }
      },
      {
        "op": "resume"
      }
    ],
    "rows": [
      {
        "graphic": "Tick",
        "src": "operator",
        "data": {
          "f0": "a\nB\nc"
        }
      }
    ],
    "data_after": {
      "lines": [
        "a",
        "B",
        "c"
      ]
    }
  },
  {
    "name": "a press that takes a key out of a list row supersedes a held /update for it",
    "bindings": {
      "Grid": {
        "f0": "drivers.0.pit"
      }
    },
    "data": {
      "drivers": [
        {
          "gap": 1,
          "pit": "OUT"
        }
      ]
    },
    "steps": [
      {
        "op": "pause"
      },
      {
        "op": "update",
        "graphic": "Grid",
        "data": {
          "f0": "IN"
        }
      },
      {
        "op": "press",
        "patch": {
          "drivers": [
            {
              "gap": 1
            }
          ]
        }
      },
      {
        "op": "resume"
      }
    ],
    "rows": [],
    "data_after": {
      "drivers": [
        {
          "gap": 1
        }
      ]
    }
  },
  {
    "name": "a list add while paused keeps the lines the API added, and Resume airs both",
    "bindings": {
      "Board": {
        "f0": "called"
      }
    },
    "data": {
      "called": [
        "B1"
      ]
    },
    "steps": [
      {
        "op": "pause"
      },
      {
        "op": "patch",
        "patch": {
          "called": [
            "B1",
            "B7"
          ]
        }
      },
      {
        "op": "list",
        "path": "called",
        "add": "G5"
      },
      {
        "op": "resume"
      }
    ],
    "rows": [
      {
        "graphic": "Board",
        "src": "operator",
        "data": {
          "f0": "B1\nG5"
        }
      },
      {
        "graphic": "Board",
        "src": "api",
        "data": {
          "f0": "B1\nB7\nG5"
        }
      }
    ],
    "data_after": {
      "called": [
        "B1",
        "B7",
        "G5"
      ]
    }
  },
  {
    "name": "a list remove while paused takes the line off the API's list and keeps the lines it added",
    "bindings": {
      "Board": {
        "f0": "called"
      }
    },
    "data": {
      "called": [
        "B1",
        "N3"
      ]
    },
    "steps": [
      {
        "op": "pause"
      },
      {
        "op": "patch",
        "patch": {
          "called": [
            "B1",
            "N3",
            "B7"
          ]
        }
      },
      {
        "op": "list",
        "path": "called",
        "remove": "N3"
      },
      {
        "op": "resume"
      }
    ],
    "rows": [
      {
        "graphic": "Board",
        "src": "operator",
        "data": {
          "f0": "B1"
        }
      },
      {
        "graphic": "Board",
        "src": "api",
        "data": {
          "f0": "B1\nB7"
        }
      }
    ],
    "data_after": {
      "called": [
        "B1",
        "B7"
      ]
    }
  },
  {
    "name": "a list remove while paused of a line the API already removed leaves the API's list",
    "bindings": {
      "Board": {
        "f0": "called"
      }
    },
    "data": {
      "called": [
        "B1",
        "N3"
      ]
    },
    "steps": [
      {
        "op": "pause"
      },
      {
        "op": "patch",
        "patch": {
          "called": [
            "B1"
          ]
        }
      },
      {
        "op": "list",
        "path": "called",
        "remove": "N3"
      },
      {
        "op": "resume"
      }
    ],
    "rows": [
      {
        "graphic": "Board",
        "src": "operator",
        "data": {
          "f0": "B1"
        }
      }
    ],
    "data_after": {
      "called": [
        "B1"
      ]
    }
  },
  {
    "name": "a list the API sends after a list press while paused is the final list",
    "bindings": {
      "Board": {
        "f0": "called"
      }
    },
    "data": {
      "called": [
        "B1"
      ]
    },
    "steps": [
      {
        "op": "pause"
      },
      {
        "op": "list",
        "path": "called",
        "add": "G5"
      },
      {
        "op": "patch",
        "patch": {
          "called": [
            "B1",
            "B7"
          ]
        }
      },
      {
        "op": "resume"
      }
    ],
    "rows": [
      {
        "graphic": "Board",
        "src": "operator",
        "data": {
          "f0": "B1\nG5"
        }
      },
      {
        "graphic": "Board",
        "src": "api",
        "data": {
          "f0": "B1\nB7"
        }
      }
    ],
    "data_after": {
      "called": [
        "B1",
        "B7"
      ]
    }
  },
  {
    "name": "a list press after a held /update for the list supersedes it",
    "bindings": {
      "Board": {
        "f0": "called"
      }
    },
    "data": {
      "called": [
        "B1"
      ]
    },
    "steps": [
      {
        "op": "pause"
      },
      {
        "op": "update",
        "graphic": "Board",
        "data": {
          "f0": "X"
        }
      },
      {
        "op": "list",
        "path": "called",
        "add": "G5"
      },
      {
        "op": "resume"
      }
    ],
    "rows": [
      {
        "graphic": "Board",
        "src": "operator",
        "data": {
          "f0": "B1\nG5"
        }
      }
    ],
    "data_after": {
      "called": [
        "B1",
        "G5"
      ]
    }
  },
  {
    "name": "a list add while paused on a list the API removed starts the API's list again",
    "bindings": {
      "Board": {
        "f0": "called"
      }
    },
    "data": {
      "called": [
        "B1"
      ]
    },
    "steps": [
      {
        "op": "pause"
      },
      {
        "op": "patch",
        "patch": {
          "called": null
        }
      },
      {
        "op": "list",
        "path": "called",
        "add": "G5"
      },
      {
        "op": "resume"
      }
    ],
    "rows": [
      {
        "graphic": "Board",
        "src": "operator",
        "data": {
          "f0": "B1\nG5"
        }
      },
      {
        "graphic": "Board",
        "src": "api",
        "data": {
          "f0": "G5"
        }
      }
    ],
    "data_after": {
      "called": [
        "G5"
      ]
    }
  },
  {
    "name": "a list held as lines of text takes a list add while paused the same way",
    "bindings": {
      "Board": {
        "f0": "called"
      }
    },
    "data": {
      "called": "B1"
    },
    "steps": [
      {
        "op": "pause"
      },
      {
        "op": "patch",
        "patch": {
          "called": "B1\nB7"
        }
      },
      {
        "op": "list",
        "path": "called",
        "add": "G5"
      },
      {
        "op": "resume"
      }
    ],
    "rows": [
      {
        "graphic": "Board",
        "src": "operator",
        "data": {
          "f0": "B1\nG5"
        }
      },
      {
        "graphic": "Board",
        "src": "api",
        "data": {
          "f0": "B1\nB7\nG5"
        }
      }
    ],
    "data_after": {
      "called": "B1\nB7\nG5"
    }
  },
  {
    "name": "an add and a remove of one line in one batch while paused leave the API's list as it held it",
    "bindings": {
      "Board": {
        "f0": "called"
      }
    },
    "data": {
      "called": [
        "B1"
      ]
    },
    "steps": [
      {
        "op": "pause"
      },
      {
        "op": "patch",
        "patch": {
          "called": [
            "B1",
            "B7"
          ]
        }
      },
      {
        "op": "list",
        "presses": [
          {
            "path": "called",
            "add": "G5"
          },
          {
            "path": "called",
            "remove": "G5"
          }
        ]
      },
      {
        "op": "resume"
      }
    ],
    "rows": [
      {
        "graphic": "Board",
        "src": "api",
        "data": {
          "f0": "B1\nB7"
        }
      }
    ],
    "data_after": {
      "called": [
        "B1",
        "B7"
      ]
    }
  },
  {
    "name": "a list inside a list row takes a list press while paused whole, over the API's list, as before",
    "bindings": {
      "Board": {
        "f0": "rounds.0.called"
      }
    },
    "data": {
      "rounds": [
        {
          "called": [
            "B1"
          ]
        }
      ]
    },
    "steps": [
      {
        "op": "pause"
      },
      {
        "op": "patch",
        "patch": {
          "rounds": [
            {
              "called": [
                "B1",
                "B7"
              ]
            }
          ]
        }
      },
      {
        "op": "list",
        "path": "rounds.0.called",
        "add": "G5"
      },
      {
        "op": "resume"
      }
    ],
    "rows": [
      {
        "graphic": "Board",
        "src": "operator",
        "data": {
          "f0": "B1\nG5"
        }
      }
    ],
    "data_after": {
      "rounds": [
        {
          "called": [
            "B1",
            "G5"
          ]
        }
      ]
    }
  },
  {
    "name": "a list the API turned into a number while paused takes a list press whole, as before",
    "bindings": {
      "Board": {
        "f0": "called"
      }
    },
    "data": {
      "called": [
        "B1"
      ]
    },
    "steps": [
      {
        "op": "pause"
      },
      {
        "op": "patch",
        "patch": {
          "called": 7
        }
      },
      {
        "op": "list",
        "path": "called",
        "add": "G5"
      },
      {
        "op": "resume"
      }
    ],
    "rows": [
      {
        "graphic": "Board",
        "src": "operator",
        "data": {
          "f0": "B1\nG5"
        }
      }
    ],
    "data_after": {
      "called": [
        "B1",
        "G5"
      ]
    }
  },
  {
    "name": "a hosted press of the on-air list leaf wins over held values for that leaf",
    "bindings": {
      "Grid": {
        "f0": "drivers.0.gap",
        "f1": "drivers.1.gap"
      }
    },
    "data": {
      "drivers": [
        {
          "gap": 1
        },
        {
          "gap": 2
        }
      ]
    },
    "steps": [
      {
        "op": "pause"
      },
      {
        "op": "patch",
        "patch": {
          "drivers": [
            {
              "gap": 3
            },
            {
              "gap": 4
            }
          ]
        }
      },
      {
        "op": "update",
        "graphic": "Grid",
        "data": {
          "f0": "9",
          "f1": "8"
        }
      },
      {
        "op": "leaf",
        "path": "drivers.0.gap",
        "text": "1"
      },
      {
        "op": "resume"
      }
    ],
    "rows": [
      {
        "graphic": "Grid",
        "src": "api",
        "data": {
          "f1": "8"
        }
      }
    ],
    "data_after": {
      "drivers": [
        {
          "gap": 1
        },
        {
          "gap": 4
        }
      ]
    }
  },
  {
    "name": "an owner path write of the on-air list leaf wins over held values for that leaf",
    "bindings": {
      "Grid": {
        "f0": "drivers.0.gap",
        "f1": "drivers.1.gap"
      }
    },
    "data": {
      "drivers": [
        {
          "gap": 1
        },
        {
          "gap": 2
        }
      ]
    },
    "steps": [
      {
        "op": "pause"
      },
      {
        "op": "patch",
        "patch": {
          "drivers": [
            {
              "gap": 3
            },
            {
              "gap": 4
            }
          ]
        }
      },
      {
        "op": "update",
        "graphic": "Grid",
        "data": {
          "f0": "9"
        }
      },
      {
        "op": "owner-leaf",
        "writes": [
          {
            "path": "drivers.0.gap",
            "value": 1
          }
        ]
      },
      {
        "op": "resume"
      }
    ],
    "rows": [
      {
        "graphic": "Grid",
        "src": "api",
        "data": {
          "f1": "4"
        }
      }
    ],
    "data_after": {
      "drivers": [
        {
          "gap": 1
        },
        {
          "gap": 4
        }
      ]
    }
  },
  {
    "name": "a later feed write wins over a same-leaf press even when its ID is retried",
    "bindings": {
      "Grid": {
        "f0": "drivers.0.gap",
        "f1": "drivers.1.gap"
      }
    },
    "data": {
      "drivers": [
        {
          "gap": 1
        },
        {
          "gap": 2
        }
      ]
    },
    "steps": [
      {
        "op": "pause"
      },
      {
        "op": "patch",
        "patch": {
          "drivers": [
            {
              "gap": 3
            },
            {
              "gap": 4
            }
          ]
        }
      },
      {
        "op": "leaf",
        "id": "088fd8ac-245d-468e-852d-e2c154ba289d",
        "path": "drivers.0.gap",
        "text": "1"
      },
      {
        "op": "patch",
        "patch": {
          "drivers": [
            {
              "gap": 5
            },
            {
              "gap": 4
            }
          ]
        }
      },
      {
        "op": "leaf",
        "id": "088fd8ac-245d-468e-852d-e2c154ba289d",
        "path": "drivers.0.gap",
        "text": "1"
      },
      {
        "op": "resume"
      }
    ],
    "rows": [
      {
        "graphic": "Grid",
        "src": "api",
        "data": {
          "f0": "5",
          "f1": "4"
        }
      }
    ],
    "data_after": {
      "drivers": [
        {
          "gap": 5
        },
        {
          "gap": 4
        }
      ]
    }
  },
  {
    "name": "a same-leaf press never restores a list the paused feed removed",
    "bindings": {
      "Grid": {
        "f0": "drivers.0.gap",
        "f1": "drivers.1.gap"
      }
    },
    "data": {
      "drivers": [
        {
          "gap": 1
        },
        {
          "gap": 2
        }
      ]
    },
    "steps": [
      {
        "op": "pause"
      },
      {
        "op": "patch",
        "patch": {
          "drivers": null
        }
      },
      {
        "op": "leaf",
        "path": "drivers.0.gap",
        "text": "1"
      },
      {
        "op": "resume"
      }
    ],
    "rows": [],
    "data_after": {}
  },
  {
    "name": "an unpaused repeat on an indexed leaf still emits no row",
    "bindings": {
      "Grid": {
        "f0": "drivers.0.gap",
        "f1": "drivers.1.gap"
      }
    },
    "data": {
      "drivers": [
        {
          "gap": 1
        },
        {
          "gap": 2
        }
      ]
    },
    "steps": [
      {
        "op": "leaf",
        "path": "drivers.0.gap",
        "text": "1"
      }
    ],
    "rows": [],
    "data_after": {
      "drivers": [
        {
          "gap": 1
        },
        {
          "gap": 2
        }
      ]
    }
  },
  {
    name: 'a hosted press under a branch the paused feed deleted stays live only until Resume',
    bindings: { Board: { f0: 'board.called', f1: 'clock' } },
    data: { board: { called: 'B1' }, clock: 12 },
    steps: [
      { op: 'pause' },
      { op: 'patch', patch: { board: null, clock: 15 } },
      { op: 'leaf', path: 'board.called', text: 'Called' },
      { op: 'data', expect: { board: { called: 'Called' }, clock: 12 } },
      { op: 'resume' },
    ],
    rows: [
      { graphic: 'Board', src: 'operator', data: { f0: 'Called' } },
      { graphic: 'Board', src: 'api', data: { f1: '15' } },
    ],
    data_after: { clock: 15 },
  },
  {
    name: 'a list press under a branch the paused feed deleted does not recreate the branch',
    bindings: { Board: { f0: 'show.board.called' } },
    data: { show: { board: { called: [ 'B1' ] }, title: 'The final' } },
    steps: [
      { op: 'pause' },
      { op: 'patch', patch: { show: { board: null } } },
      { op: 'list', path: 'show.board.called', add: 'G5' },
      { op: 'data', expect: { show: { board: { called: [ 'B1', 'G5' ] }, title: 'The final' } } },
      { op: 'resume' },
    ],
    rows: [
      { graphic: 'Board', src: 'operator', data: { f0: 'B1\nG5' } },
    ],
    data_after: { show: { title: 'The final' } },
  },
  {
    name: 'a paused operator can add a branch the feed did not delete',
    bindings: { Board: { f0: 'board.called' } },
    data: {},
    steps: [
      { op: 'pause' },
      { op: 'leaf', path: 'board.called', text: 'Called' },
      { op: 'resume' },
    ],
    rows: [
      { graphic: 'Board', src: 'operator', data: { f0: 'Called' } },
    ],
    data_after: { board: { called: 'Called' } },
  },
  {
    name: 'a feed that restores its deleted branch lets a later operator edit join it',
    bindings: { Board: { f0: 'board.called' } },
    data: { board: { called: 'B1' } },
    steps: [
      { op: 'pause' },
      { op: 'patch', patch: { board: null } },
      { op: 'patch', patch: { board: { called: 'G5', title: 'The final' } } },
      { op: 'leaf', path: 'board.called', text: 'Called' },
      { op: 'resume' },
    ],
    rows: [
      { graphic: 'Board', src: 'operator', data: { f0: 'Called' } },
    ],
    data_after: { board: { called: 'Called', title: 'The final' } },
  },
  {
    name: 'a branch the feed created and deleted entirely during Pause stays deleted',
    bindings: { Board: { f0: 'board.called' } },
    data: {},
    steps: [
      { op: 'pause' },
      { op: 'patch', patch: { board: { called: 'B1' } } },
      { op: 'patch', patch: { board: null } },
      { op: 'leaf', path: 'board.called', text: 'Called' },
      { op: 'data', expect: { board: { called: 'Called' } } },
      { op: 'resume' },
    ],
    rows: [
      { graphic: 'Board', src: 'operator', data: { f0: 'Called' } },
    ],
    data_after: {},
  },
  {
    name: 'an explicit restore brings back the on-air branch and leaves held sibling fields alone',
    bindings: { Board: { f0: 'board.called', f1: 'clock' } },
    data: { board: { called: 'B1' }, clock: 12 },
    steps: [
      { op: 'pause' },
      { op: 'patch', patch: { board: null, clock: 15 } },
      { op: 'leaf', path: 'board.called', text: 'Called' },
      { op: 'update', graphic: 'Board', data: { f0: 'Held name', f1: 'Held clock' } },
      { op: 'restore', path: [ 'board' ] },
      { op: 'data', expect: { board: { called: 'Called' }, clock: 12 } },
      { op: 'resume' },
    ],
    rows: [
      { graphic: 'Board', src: 'operator', data: { f0: 'Called' } },
      { graphic: 'Board', src: 'api', data: { f1: 'Held clock' } },
    ],
    data_after: { board: { called: 'Called' }, clock: 15 },
  },
  {
    name: 'a repeated restore token cannot undo a second deletion',
    bindings: { Board: { f0: 'board.called' } },
    data: { board: { called: 'B1' } },
    steps: [
      { op: 'pause' },
      { op: 'patch', patch: { board: null } },
      { op: 'leaf', path: 'board.called', text: 'Called' },
      { op: 'restore', path: [ 'board' ] },
      { op: 'patch', patch: { board: null } },
      { op: 'restore-stale', path: [ 'board' ] },
      { op: 'resume' },
    ],
    rows: [
      { graphic: 'Board', src: 'operator', data: { f0: 'Called' } },
    ],
    data_after: {},
  },
  {
    name: 'restoring a literal dotted key does not consume a held update for a nested binding',
    bindings: { Board: { f0: 'board.calls.title' } },
    data: { 'board.calls': { title: 'Literal' }, board: { calls: { title: 'Nested' } } },
    steps: [
      { op: 'pause' },
      { op: 'patch', patch: { 'board.calls': null } },
      { op: 'update', graphic: 'Board', data: { f0: 'Held nested title' } },
      { op: 'restore', path: [ 'board.calls' ] },
      { op: 'resume' },
    ],
    rows: [
      { graphic: 'Board', src: 'api', data: { f0: 'Held nested title' } },
    ],
    data_after: { 'board.calls': { title: 'Literal' }, board: { calls: { title: 'Nested' } } },
  },
  {
    name: 'restoring a nested branch preserves held data elsewhere in the parent object',
    bindings: { Board: { f0: 'show.board.called', f1: 'show.clock' } },
    data: { show: { board: { called: 'B1' }, clock: 12 } },
    steps: [
      { op: 'pause' },
      { op: 'patch', patch: { show: { board: null, clock: 15 } } },
      { op: 'leaf', path: 'show.board.called', text: 'Called' },
      { op: 'restore', path: [ 'show', 'board' ] },
      { op: 'resume' },
    ],
    rows: [
      { graphic: 'Board', src: 'operator', data: { f0: 'Called' } },
      { graphic: 'Board', src: 'api', data: { f1: '15' } },
    ],
    data_after: { show: { board: { called: 'Called' }, clock: 15 } },
  },
  {
    name: 'the paused feed deleting a parent subsumes its earlier descendant deletion',
    bindings: { Board: { f0: 'show.board.called', f1: 'show.clock' } },
    data: { show: { board: { called: 'B1' }, clock: 12 } },
    steps: [
      { op: 'pause' },
      { op: 'patch', patch: { show: { board: null } } },
      { op: 'patch', patch: { show: null } },
      { op: 'restore', path: [ 'show' ], choices: [ [ 'show' ] ] },
      { op: 'resume' },
    ],
    rows: [],
    data_after: { show: { board: { called: 'B1' }, clock: 12 } },
  },
  {
    name: 'an empty operator merge object is not an explicit branch restore',
    bindings: { Board: { f0: 'board.called' } },
    data: { board: { called: 'B1' } },
    steps: [
      { op: 'pause' },
      { op: 'patch', patch: { board: null } },
      { op: 'press', patch: { board: {} } },
      { op: 'data', expect: { board: { called: 'B1' } } },
      { op: 'resume' },
    ],
    rows: [],
    data_after: {},
  },
  {
    name: 'a feed value at the deleted path ends the deletion and takes later merges as before',
    bindings: { Board: { f0: 'board.match.called' } },
    data: { board: { match: { called: 'B1' } } },
    steps: [
      { op: 'pause' },
      { op: 'patch', patch: { board: null } },
      { op: 'patch', patch: { board: 4 } },
      { op: 'leaf', path: 'board.match.called', text: 'Called' },
      { op: 'resume' },
    ],
    rows: [
      { graphic: 'Board', src: 'operator', data: { f0: 'Called' } },
    ],
    data_after: { board: { match: { called: 'Called' } } },
  },
];
