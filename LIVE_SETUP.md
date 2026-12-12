# Turning on live features (canvas, stickers, his letters)

Everything saved there is encrypted in the browser first. Supabase only stores scrambled text.
Skip this file and the rest of the site still works; the live parts just stay switched off.

1. Create a free account + project at supabase.com (no card). Pick any region near you.
2. **Authentication > Sign In / Providers**: turn OFF "Allow new users to sign up".
3. **SQL Editor**: paste this and run it.

```sql
create table public.items (
  id bigint generated always as identity primary key,
  data text not null check (length(data) < 200000),
  created_at timestamptz default now()
);
alter table public.items enable row level security;
create policy "read"  on public.items for select to authenticated using (true);
create policy "write" on public.items for insert to authenticated with check (true);
grant select, insert on public.items to authenticated;
```

3b. **SQL Editor** again: add private storage for uploaded images (run this too).

```sql
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('uploads', 'uploads', false, 10485760, array['application/octet-stream'])
on conflict (id) do update set public = false, file_size_limit = 10485760, allowed_mime_types = array['application/octet-stream'];
create policy "uploads read" on storage.objects for select to authenticated using (bucket_id = 'uploads');
create policy "uploads add"  on storage.objects for insert to authenticated with check (bucket_id = 'uploads');
```

4. Run `npm run build` (enter your site passphrase). At the end it prints a long **"Shared Supabase account password"**. Copy it.
5. **Authentication > Users > Add user > Create new user**: email `us@example.com` (any address works),
   password = the long value from step 4, tick "Auto Confirm User".
6. **Project Settings > API**: copy the Project URL and the anon/publishable key.
7. Put url, key and the email into `docs/config.js` (and change `names`, add `since` / `birthday`).
8. Run `npm run build`, then `npm run preview`. `index.html` is the passphrase page; after unlocking it opens `app.html`. Try the canvas or stickers. A successful connection shows `live ✓ connected`; a `live error` message includes the Supabase failure. To update the hosted site, commit and push your changes and wait for GitHub Pages to redeploy; a local build or preview does not publish changes. After deployment, hard-refresh the page.

Keep-alive (optional): add repo secrets SUPABASE_URL and SUPABASE_KEY so `.github/workflows/keepalive.yml`
can ping the project. Opening the site regularly also counts as activity.
Never put a `service_role` key anywhere in this project.

## Adding songs

Put audio files in `content/songs/` (`mp3`, `m4a`, `aac`, `ogg`, `oga`, `wav`, `flac`, or `webm`).
The filename becomes the displayed title. For cover art, add an image with the same filename,
such as `song-name.mp3` and `song-name.jpg`. Run `npm run build` to encrypt and include the songs;
files larger than 900 KiB are converted to mono Opus and the bitrate is lowered as needed to keep
the encrypted file under 1 MB. Smaller files keep their original format. The player loads audio
only after someone presses play.
