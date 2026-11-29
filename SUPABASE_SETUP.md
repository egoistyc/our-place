# Shared gallery setup

The shared gallery uses a private Supabase Storage bucket. Image data is resized
in the browser, encrypted with the site's passphrase, and only then uploaded.
Supabase stores ciphertext. The email/password used to sign in to Supabase is
separate from the site's decryption passphrase.

## 1. Configure the Supabase project

1. Create a Supabase project.
2. In **Authentication → Users**, create exactly two user accounts: yours and
   your visitor's. Give each person their own sign-in email and password.
3. In **Project Settings → API**, copy the Project URL and the publishable
   (anon) key into `docs/supabase-config.js`. These are browser-visible values;
   never put a `service_role` or secret key in this website.
4. In the SQL editor, run the SQL below. Replace both UUID placeholders with
   the corresponding user IDs shown in **Authentication → Users**.

```sql
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('shared-gallery', 'shared-gallery', false, 11534336, array['application/octet-stream'])
on conflict (id) do update
set public = false,
    file_size_limit = 11534336,
    allowed_mime_types = array['application/octet-stream'];

create table if not exists public.gallery_uploaders (
  user_id uuid primary key references auth.users(id) on delete cascade
);
alter table public.gallery_uploaders enable row level security;
grant select on public.gallery_uploaders to authenticated;

drop policy if exists "Uploader can read own gallery access" on public.gallery_uploaders;
create policy "Uploader can read own gallery access"
on public.gallery_uploaders for select to authenticated
using (user_id = auth.uid());

drop policy if exists "Approved users can read shared photos" on storage.objects;
create policy "Approved users can read shared photos"
on storage.objects for select to authenticated
using (
  bucket_id = 'shared-gallery'
  and exists (select 1 from public.gallery_uploaders where user_id = auth.uid())
);

drop policy if exists "Approved users can add shared photos" on storage.objects;
create policy "Approved users can add shared photos"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'shared-gallery'
  and exists (select 1 from public.gallery_uploaders where user_id = auth.uid())
);

insert into public.gallery_uploaders (user_id)
values ('REPLACE_WITH_FIRST_USER_UUID'), ('REPLACE_WITH_SECOND_USER_UUID')
on conflict do nothing;
```

The policies allow only those two accounts to list, download, or upload files.
They do not allow deleting or replacing gallery files. Keep the Supabase project
private and do not add public-bucket access policies.

## 2. Build and preview

From the project directory, run:

```powershell
npm.cmd install
$env:PASSPHRASE = 'your-site-passphrase'
npm.cmd run build
npm.cmd run preview
```

Open the preview URL, unlock the site with the site passphrase, then open
**drawings**. Each approved person signs in with their own Supabase account.
The **add a photo** button opens the device's image picker; source images are
limited to 20 MB, and the resized image is limited to 10 MB before encryption.
