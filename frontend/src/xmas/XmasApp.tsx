import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { findMember, type Member } from "./config";
import {
  createGiftStore,
  describeError,
  type Gift,
  type GiftStore,
  type NewGift,
  type Wishlists as WishlistData,
} from "./gifts";
import {
  forgetSession,
  loadGoogle,
  loadStoredSession,
  type Session,
} from "./google";

// One muted ink per person, in member-list order; all pass 4.5:1 with white
const AVATAR_COLOURS = ["#7a2e2e", "#3b4a6b", "#2f4a3a", "#6b4a2f", "#5a3b5e"];

const slugFor = (member: Member) => member.name.toLowerCase();

/** Only http(s) links are shown as links; anything else stays plain text */
const safeHref = (link: string): string | undefined => {
  try {
    const url = new URL(link);
    return url.protocol === "https:" || url.protocol === "http:"
      ? url.href
      : undefined;
  } catch {
    return undefined;
  }
};

/** People paste "amazon.com/…" without a scheme */
const normaliseLink = (link: string): string | undefined => {
  const trimmed = link.trim();
  if (!trimmed) {
    return undefined;
  }
  return /^[a-z][a-z0-9+.-]*:/i.test(trimmed) ? trimmed : `https://${trimmed}`;
};

// Each list has its own #name, so the browser's back button and swipe-back
// return to the people list as they would in an app
const subscribeToHash = (onChange: () => void) => {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
};
const readHash = () => {
  const hash = window.location.hash.slice(1);
  try {
    return decodeURIComponent(hash);
  } catch {
    // A mangled link (#amy%) just opens the people list
    return hash;
  }
};
const useHash = () => useSyncExternalStore(subscribeToHash, readHash);

const Chevron = (): React.ReactElement => (
  <svg
    aria-hidden="true"
    width="8"
    height="14"
    viewBox="0 0 8 14"
    fill="none"
    stroke="var(--chevron)"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M1 1l6 6-6 6" />
  </svg>
);

const BackChevron = (): React.ReactElement => (
  <svg
    aria-hidden="true"
    width="12"
    height="20"
    viewBox="0 0 12 20"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.5"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M10 2L2 10l8 8" />
  </svg>
);

const Tick = ({ fill }: { fill: string }): React.ReactElement => (
  <svg aria-hidden="true" width="22" height="22" viewBox="0 0 22 22">
    <circle cx="11" cy="11" r="11" fill={fill} />
    <path
      d="M6.5 11.5l3 3 6-6.5"
      fill="none"
      stroke="#fff"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

const GiftLink = ({ gift }: { gift: Gift }): React.ReactElement | null => {
  const href = gift.link ? safeHref(gift.link) : undefined;
  return href ? (
    <a
      className="gift-link"
      href={href}
      target="_blank"
      rel="noopener noreferrer"
    >
      {new URL(href).hostname.replace(/^www\./, "")}
    </a>
  ) : null;
};

const SignIn = ({
  onSignIn,
}: {
  onSignIn: (session: Session) => void;
}): React.ReactElement => {
  const button = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    loadGoogle(onSignIn)
      .then((google) => {
        if (cancelled || !button.current) {
          return;
        }
        button.current.replaceChildren();
        google.accounts.id.renderButton(button.current, {
          theme: "outline",
          size: "large",
          shape: "pill",
        });
        google.accounts.id.prompt();
      })
      .catch((reason: Error) => setError(reason.message));
    return () => {
      cancelled = true;
    };
  }, [onSignIn]);

  return (
    <div className="group sign-in">
      <div>Sign in to see everyone's wishlists.</div>
      <div ref={button} style={{ minHeight: 44 }} />
      {error && (
        <div role="alert" className="status yours">
          {error}
        </div>
      )}
    </div>
  );
};

/** Grows a textarea with its text where CSS field-sizing isn't supported (Safari) */
const fitHeight = (box: HTMLTextAreaElement) => {
  box.style.height = "auto";
  box.style.height = `${box.scrollHeight}px`;
};

/**
 * Adds a new gift or, given `editing`, changes one in place. Like Reminders,
 * an edit is kept when you tap away; Cancel or Escape throws it away.
 */
const GiftForm = ({
  editing,
  onSave,
  onCancel,
}: {
  editing?: Gift;
  /** Resolves true once saved */
  onSave: (gift: NewGift) => Promise<boolean>;
  onCancel?: () => void;
}): React.ReactElement => {
  const [description, setDescription] = useState(editing?.description ?? "");
  const [link, setLink] = useState(editing?.link ?? "");
  const [saving, setSaving] = useState(false);
  const descriptionBox = useRef<HTMLTextAreaElement>(null);
  const id = editing ? `edit-${editing.id}` : "new-gift";

  // An edit opens with the cursor at the end of the text, sized to fit it
  useLayoutEffect(() => {
    const box = descriptionBox.current;
    if (editing && box) {
      fitHeight(box);
      box.focus();
      box.setSelectionRange(box.value.length, box.value.length);
    }
    // Only when the form opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const save = async () => {
    const gift = {
      description: description.trim(),
      link: normaliseLink(link),
    };
    if (saving) {
      return;
    }
    if (editing) {
      // Emptying the text and tapping away keeps the gift as it was;
      // the minus is how to delete it
      const unchanged =
        gift.description === editing.description &&
        (gift.link ?? "") === (editing.link ?? "");
      if (!gift.description || unchanged) {
        onCancel?.();
        return;
      }
    } else if (!gift.description) {
      return;
    }
    setSaving(true);
    const saved = await onSave(gift);
    setSaving(false);
    if (saved && !editing) {
      setDescription("");
      setLink("");
      // Ready for the next one, as Reminders is after Return
      if (descriptionBox.current) {
        descriptionBox.current.style.height = "";
        descriptionBox.current.focus();
      }
    }
  };

  // Buttons don't take focus on press, so pressing one doesn't count as
  // tapping away from the edit (Safari never focuses buttons anyway)
  const keepFocus = (event: React.MouseEvent) => event.preventDefault();

  return (
    <form
      className={`new-gift${editing ? " editing" : ""}`}
      data-editing={editing?.id}
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
      onBlur={(event) => {
        if (editing && !event.currentTarget.contains(event.relatedTarget)) {
          void save();
        }
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && onCancel) {
          event.preventDefault();
          onCancel();
        }
      }}
    >
      {!editing && (
        <svg
          className="plus"
          aria-hidden="true"
          width="22"
          height="22"
          viewBox="0 0 24 24"
          fill="none"
          stroke="var(--accent)"
          strokeWidth="2"
          strokeLinecap="round"
        >
          <circle cx="12" cy="12" r="10" />
          <path d="M12 7v10M7 12h10" />
        </svg>
      )}
      <div className="new-gift-fields">
        <label className="visually-hidden" htmlFor={`${id}-description`}>
          Description
        </label>
        <textarea
          id={`${id}-description`}
          ref={descriptionBox}
          rows={1}
          placeholder={editing ? "Description" : "New Gift"}
          maxLength={500}
          value={description}
          onChange={(event) => {
            setDescription(event.target.value);
            // A one-line box would hide everything past the first line
            fitHeight(event.target);
          }}
          onKeyDown={(event) => {
            // Return makes a new line; ⌘ or Ctrl + Return saves
            if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
              event.currentTarget.form?.requestSubmit();
            }
          }}
        />
        <label className="visually-hidden" htmlFor={`${id}-link`}>
          Link
        </label>
        <input
          id={`${id}-link`}
          inputMode="url"
          autoCapitalize="none"
          autoCorrect="off"
          placeholder="Link"
          maxLength={1000}
          value={link}
          onChange={(event) => setLink(event.target.value)}
        />
        {editing && (
          <div className="edit-actions">
            <button
              type="button"
              className="text-button cancel"
              onMouseDown={keepFocus}
              onClick={onCancel}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="text-button"
              onMouseDown={keepFocus}
              disabled={saving || !description.trim()}
            >
              Done
            </button>
          </div>
        )}
      </div>
      {!editing && description.trim() && (
        <button type="submit" className="text-button" disabled={saving}>
          Add
        </button>
      )}
    </form>
  );
};

const People = ({
  me,
  members,
  gifts,
  onOpen,
}: {
  me: string;
  members: Member[];
  gifts: Gift[];
  onOpen: (member: Member) => void;
}): React.ReactElement => {
  // Me first, then everyone else in member-list order
  const people = [
    ...members.filter((m) => m.email === me),
    ...members.filter((m) => m.email !== me),
  ];
  return (
    <>
      <h1 className="large-title" tabIndex={-1}>
        Wishlists
      </h1>
      <p className="section-label">The Family</p>
      <div className="group">
        {people.map((member) => {
          const isMe = member.email === me;
          const theirs = gifts.filter((g) => g.wishedBy === member.email);
          // Your own count includes claimed gifts, so it gives nothing away
          const count = isMe
            ? theirs.length
            : theirs.filter((g) => !g.boughtBy).length;
          return (
            <button
              key={member.email}
              className="person"
              onClick={() => onOpen(member)}
            >
              <span
                className="avatar"
                style={{
                  background:
                    AVATAR_COLOURS[
                      members.indexOf(member) % AVATAR_COLOURS.length
                    ],
                }}
              >
                {member.name[0]}
              </span>
              <span className="person-name">
                {isMe ? "My List" : member.name}
              </span>
              <span className="count">{count}</span>
              <Chevron />
            </button>
          );
        })}
      </div>
      <p className="footnote">Numbers show unclaimed gifts.</p>
    </>
  );
};

const MyList = ({
  gifts,
  onAdd,
  onEdit,
  onRemove,
}: {
  gifts: Gift[];
  onAdd: (gift: NewGift) => Promise<boolean>;
  onEdit: (gift: Gift, change: NewGift) => Promise<boolean>;
  onRemove: (gift: Gift) => void;
}): React.ReactElement => {
  // Like iOS edit mode: the minus only reveals Delete, so one stray tap can't
  // lose a gift
  const [confirming, setConfirming] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const refocus = useRef<string | null>(null);

  // Done, Cancel or Escape puts keyboard focus back on the gift; tapping
  // away leaves it wherever the tap went. Checked before saving, because
  // Done is disabled (and so loses focus) while the save is in flight.
  const focusIsIn = (id: string) =>
    Boolean(document.activeElement?.closest(`form[data-editing="${id}"]`));

  /** Closes this gift's edit, unless another gift's edit has opened since */
  const closeEdit = (id: string, refocusGift: boolean) => {
    if (refocusGift) {
      refocus.current = id;
    }
    setEditing((current) => (current === id ? null : current));
  };

  useEffect(() => {
    if (editing === null && refocus.current) {
      document.getElementById(`gift-${refocus.current}`)?.focus();
      refocus.current = null;
    }
  }, [editing]);

  return (
    <>
      <div className="group">
        {gifts.map((gift) =>
          editing === gift.id ? (
            <GiftForm
              key={gift.id}
              editing={gift}
              onSave={async (change) => {
                const refocusGift = focusIsIn(gift.id);
                const saved = await onEdit(gift, change);
                if (saved) {
                  closeEdit(gift.id, refocusGift);
                }
                return saved;
              }}
              onCancel={() => closeEdit(gift.id, focusIsIn(gift.id))}
            />
          ) : (
            <div key={gift.id} className="gift-row mine-row">
              <div className="gift-text">
                <button
                  id={`gift-${gift.id}`}
                  className="edit-target gift-description"
                  onClick={() => setEditing(gift.id)}
                >
                  <span className="visually-hidden">Edit </span>
                  {gift.description}
                </button>
                <GiftLink gift={gift} />
              </div>
              {confirming === gift.id ? (
                <button
                  className="delete-button"
                  autoFocus
                  onClick={() => {
                    setConfirming(null);
                    onRemove(gift);
                  }}
                  onBlur={() => setConfirming(null)}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") {
                      setConfirming(null);
                    }
                  }}
                >
                  Delete
                </button>
              ) : (
                <button
                  className="icon-button"
                  aria-label={`Delete ${gift.description}`}
                  onClick={() => setConfirming(gift.id)}
                >
                  <svg
                    aria-hidden="true"
                    width="22"
                    height="22"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="var(--danger)"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                  >
                    <circle cx="12" cy="12" r="10" />
                    <path d="M7 12h10" />
                  </svg>
                </button>
              )}
            </div>
          ),
        )}
        <GiftForm onSave={onAdd} />
      </div>
      {gifts.length > 0 && (
        <p className="footnote">
          Tap a gift to change it. You can't see which of your gifts are
          claimed.
        </p>
      )}
    </>
  );
};

const TheirList = ({
  me,
  name,
  nameFor,
  gifts,
  onToggle,
}: {
  me: string;
  name: string;
  nameFor: (email: string) => string;
  gifts: Gift[];
  onToggle: (gift: Gift) => void;
}): React.ReactElement => (
  <>
    <div className="group">
      {gifts.length === 0 && (
        <div className="empty">
          <strong>No Gifts</strong>
          Gifts {name} adds will appear here.
        </div>
      )}
      {gifts.map((gift) => {
        const yours = gift.boughtBy === me;
        const taken = gift.boughtBy !== undefined && !yours;
        const href = gift.link ? safeHref(gift.link) : undefined;
        return (
          <div
            key={gift.id}
            className={`gift-row their-row${taken ? " taken" : ""}`}
          >
            {/* The whole row claims, not just the circle */}
            <button
              className="claim-row"
              role="checkbox"
              aria-checked={yours}
              disabled={taken}
              onClick={() => onToggle(gift)}
            >
              <span className="claim-mark">
                {taken ? (
                  <Tick fill="var(--claimed)" />
                ) : yours ? (
                  <Tick fill="var(--accent)" />
                ) : (
                  <span className="ring" />
                )}
              </span>
              <span className="gift-text">
                <span className="gift-description">{gift.description}</span>
                {yours && <span className="status yours">Claimed by You</span>}
                {taken && (
                  <span className="status">
                    Claimed by {nameFor(gift.boughtBy!)}
                  </span>
                )}
              </span>
            </button>
            {href && (
              <a
                className="gift-link row-link"
                href={href}
                target="_blank"
                rel="noopener noreferrer"
              >
                {new URL(href).hostname.replace(/^www\./, "")}
              </a>
            )}
          </div>
        );
      })}
    </div>
    {gifts.length > 0 && (
      <p className="footnote">{name} can't see which gifts are claimed.</p>
    )}
  </>
);

const Wishlists = ({
  signedInAs,
  store,
  onSignOut,
}: {
  /** The address Google signed them in with, which may differ from `me` */
  signedInAs: string;
  store: GiftStore;
  onSignOut: () => void;
}): React.ReactElement => {
  const [data, setData] = useState<WishlistData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const openedInApp = useRef(false);
  const saving = useRef(new Set<string>());
  const hash = useHash();

  // A new screen starts keyboard focus at its title, as a page load would;
  // otherwise Tab carries on from the button that just disappeared
  const loaded = data !== null;
  useEffect(() => {
    if (loaded) {
      document.querySelector<HTMLElement>("h1")?.focus({ preventScroll: true });
    }
  }, [hash, loaded]);
  const person = data?.members.find((m) => slugFor(m) === hash);

  const refresh = useCallback(
    () =>
      store.list().then(
        (latest) => {
          setData(latest);
          setLoadFailed(false);
        },
        (reason: unknown) => {
          setError(describeError(reason));
          setLoadFailed(true);
        },
      ),
    [store],
  );

  useEffect(() => {
    void refresh();
    // Pick up other people's changes when coming back to the tab
    const onVisible = () => {
      if (document.visibilityState === "visible") {
        void refresh();
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [refresh]);

  /** Runs a write; on failure, says why and reloads so the page is current */
  const attempt = async <T,>(
    write: () => Promise<T>,
    conflict?: string,
  ): Promise<T | null> => {
    try {
      return await write();
    } catch (reason) {
      setError(describeError(reason, conflict));
      void refresh();
      return null;
    }
  };

  const setGifts = (change: (gifts: Gift[]) => Gift[]) =>
    setData(
      (current) => current && { ...current, gifts: change(current.gifts) },
    );

  const replace = (updated: Gift) =>
    setGifts((gifts) =>
      gifts.map((gift) => (gift.id === updated.id ? updated : gift)),
    );

  const open = (member: Member) => {
    openedInApp.current = true;
    window.location.hash = slugFor(member);
    window.scrollTo(0, 0);
    void refresh();
  };

  const back = () => {
    if (openedInApp.current) {
      window.history.back();
    } else {
      window.location.hash = "";
    }
  };

  const content = (): React.ReactElement => {
    if (data === null) {
      return loadFailed ? (
        <>
          <h1 className="large-title" tabIndex={-1}>
            Wishlists
          </h1>
          <div className="group empty">
            <strong>Couldn't Load Wishlists</strong>
            {error}
            <br />
            Signed in as {signedInAs}.
            <div className="card-actions">
              <button
                className="text-button"
                onClick={() => {
                  setError(null);
                  void refresh();
                }}
              >
                Try Again
              </button>
              <button className="text-button" onClick={onSignOut}>
                Use Another Account
              </button>
            </div>
          </div>
        </>
      ) : (
        <div className="spinner" role="status" aria-label="Loading" />
      );
    }
    const { gifts, members, me } = data;
    if (!person) {
      return <People me={me} members={members} gifts={gifts} onOpen={open} />;
    }
    return (
      <>
        <h1 className="large-title" tabIndex={-1}>
          {person.email === me ? "My List" : person.name}
        </h1>
        {person.email === me ? (
          <MyList
            gifts={gifts.filter((g) => g.wishedBy === me)}
            onAdd={async (gift) => {
              const added = await attempt(() => store.add(gift));
              if (added) {
                setGifts((current) => [...current, added]);
              }
              return added !== null;
            }}
            onEdit={async (gift, change) => {
              const updated = await attempt(
                () => store.edit(gift.id, change),
                "This gift was deleted.",
              );
              if (updated) {
                replace(updated);
              }
              return updated !== null;
            }}
            onRemove={async (gift) => {
              if (
                (await attempt(
                  () => store.remove(gift.id),
                  "This gift was already deleted.",
                )) !== null
              ) {
                setGifts((current) => current.filter((g) => g.id !== gift.id));
              }
            }}
          />
        ) : (
          <TheirList
            me={me}
            name={person.name}
            nameFor={(email) => findMember(members, email)?.name ?? email}
            gifts={gifts.filter((g) => g.wishedBy === person.email)}
            onToggle={async (gift) => {
              // Ignore taps while this gift's last change is still saving,
              // so a double tap can't race itself
              if (saving.current.has(gift.id)) {
                return;
              }
              saving.current.add(gift.id);
              const claiming = gift.boughtBy !== me;
              // Show the change straight away; a failure reloads the list
              replace({ ...gift, boughtBy: claiming ? me : undefined });
              const updated = await attempt(() =>
                claiming
                  ? store.markBought(gift.id)
                  : store.unmarkBought(gift.id),
              );
              saving.current.delete(gift.id);
              if (updated) {
                replace(updated);
              }
            }}
          />
        )}
      </>
    );
  };

  return (
    <>
      <div className="toolbar">
        {person && data !== null ? (
          <button className="text-button" onClick={back}>
            <BackChevron />
            Wishlists
          </button>
        ) : (
          <span />
        )}
        {/* While a #name link loads, the list it opens isn't known yet */}
        {!person && (data !== null || hash === "") && (
          <button className="text-button" onClick={onSignOut}>
            Sign Out
          </button>
        )}
      </div>
      {/* Load failures get their own card instead */}
      {error && data !== null && (
        <div className="banner" role="alert">
          <p>{error}</p>
          <button className="text-button" onClick={() => setError(null)}>
            OK
          </button>
        </div>
      )}
      {content()}
    </>
  );
};

export const XmasApp = (): React.ReactElement => {
  const [session, setSession] = useState<Session | null>(loadStoredSession);
  const store = useMemo(
    () => (session ? createGiftStore(session) : null),
    [session],
  );

  const signOut = useCallback(() => {
    forgetSession();
    // Stops One Tap signing the same account straight back in. Google may not
    // be loaded yet if the session came from storage; this runs before the
    // sign-in screen's prompt because it asks for Google first.
    void loadGoogle(setSession).then((google) =>
      google.accounts.id.disableAutoSelect(),
    );
    setSession(null);
  }, []);

  // Google ID tokens last an hour. Once it runs out, Cognito won't issue fresh
  // AWS credentials, so go back to the sign-in screen (which usually signs
  // straight back in).
  useEffect(() => {
    if (!session) {
      return;
    }
    const timeout = setTimeout(() => {
      forgetSession();
      setSession(null);
    }, session.expiresAt - Date.now());
    return () => clearTimeout(timeout);
  }, [session]);

  return (
    <main className="page">
      {!session || !store ? (
        <>
          <div className="toolbar" />
          <h1 className="large-title" tabIndex={-1}>
            Wishlists
          </h1>
          <SignIn onSignIn={setSession} />
        </>
      ) : (
        <Wishlists
          // A new account starts from a clean slate
          key={session.email}
          signedInAs={session.email}
          store={store}
          onSignOut={signOut}
        />
      )}
    </main>
  );
};
