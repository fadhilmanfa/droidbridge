// mtp-helper: membaca HP Android dalam mode "Transfer file" (MTP) lewat Shell Windows (WPD),
// tanpa USB debugging dan tanpa driver tambahan.
//
// Dikompilasi dengan csc.exe bawaan .NET Framework 4 (C# 5), jadi berjalan di semua Windows 10/11.
//
// Perintah (hasil berupa JSON di stdout):
//   mtp-helper devices                      -> [{ "id", "name" }]
//   mtp-helper list <id>                    -> [{ "id", "name", "isFolder", "size", "modified", "created" }]
//   mtp-helper copy <id> <tujuan>           -> baris JSON progress, lalu { "type": "done" }
//   mtp-helper media <id perangkat> [folder,...] -> baris JSON: storages, folder, item, lalu done
//                                               (tanpa daftar folder: galeri DCIM/Pictures/Movies, foto & video;
//                                                dengan daftar folder: backup, foto/video/audio)
//   mtp-helper info <id perangkat>          -> { name, manufacturer, model, serial, firmware, protocol, batteryLevel, powerSource, storages }
//   mtp-helper delete-batch                  -> baris JSON: done/fileError per id dari stdin, lalu allDone
// Kesalahan: { "type": "error", "message" } di stdout dengan exit code 1.

using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
using System.Text;

namespace DroidBridge.Mtp
{
    [StructLayout(LayoutKind.Sequential, Pack = 4)]
    struct PropertyKey
    {
        public Guid fmtid;
        public uint pid;
        public PropertyKey(Guid f, uint p) { fmtid = f; pid = p; }
    }

    [ComImport, Guid("43826d1e-e718-42ee-bc55-a1e261c37bfe"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IShellItem
    {
        [PreserveSig] int BindToHandler(IntPtr pbc, [In] ref Guid bhid, [In] ref Guid riid, out IntPtr ppv);
        [PreserveSig] int GetParent(out IShellItem ppsi);
        [PreserveSig] int GetDisplayName(uint sigdnName, out IntPtr ppszName);
        [PreserveSig] int GetAttributes(uint sfgaoMask, out uint psfgaoAttribs);
        [PreserveSig] int Compare(IShellItem psi, uint hint, out int piOrder);
    }

    [ComImport, Guid("7e9fb0d3-919f-4307-ab2e-9b1860310c93"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IShellItem2
    {
        // Metode IShellItem (wajib dideklarasikan ulang untuk ComImport).
        [PreserveSig] int BindToHandler(IntPtr pbc, [In] ref Guid bhid, [In] ref Guid riid, out IntPtr ppv);
        [PreserveSig] int GetParent(out IShellItem ppsi);
        [PreserveSig] int GetDisplayName(uint sigdnName, out IntPtr ppszName);
        [PreserveSig] int GetAttributes(uint sfgaoMask, out uint psfgaoAttribs);
        [PreserveSig] int Compare(IShellItem psi, uint hint, out int piOrder);
        // IShellItem2
        [PreserveSig] int GetPropertyStore(int flags, [In] ref Guid riid, out IntPtr ppv);
        [PreserveSig] int GetPropertyStoreWithCreateObject(int flags, IntPtr punkCreateObject, [In] ref Guid riid, out IntPtr ppv);
        [PreserveSig] int GetPropertyStoreForKeys(IntPtr rgKeys, uint cKeys, int flags, [In] ref Guid riid, out IntPtr ppv);
        [PreserveSig] int GetPropertyDescriptionList([In] ref PropertyKey keyType, [In] ref Guid riid, out IntPtr ppv);
        [PreserveSig] int Update(IntPtr pbc);
        [PreserveSig] int GetProperty([In] ref PropertyKey key, IntPtr ppropvar);
        [PreserveSig] int GetCLSID([In] ref PropertyKey key, out Guid pclsid);
        [PreserveSig] int GetFileTime([In] ref PropertyKey key, out System.Runtime.InteropServices.ComTypes.FILETIME pft);
        [PreserveSig] int GetInt32([In] ref PropertyKey key, out int pi);
        [PreserveSig] int GetString([In] ref PropertyKey key, out IntPtr ppsz);
        [PreserveSig] int GetUInt32([In] ref PropertyKey key, out uint pui);
        [PreserveSig] int GetUInt64([In] ref PropertyKey key, out ulong pull);
        [PreserveSig] int GetBool([In] ref PropertyKey key, out int pf);
    }

    [ComImport, Guid("70629033-e363-4a28-a567-0db78006e6d7"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IEnumShellItems
    {
        [PreserveSig] int Next(uint celt, out IShellItem rgelt, out uint pceltFetched);
        [PreserveSig] int Skip(uint celt);
        [PreserveSig] int Reset();
        [PreserveSig] int Clone(out IEnumShellItems ppenum);
    }

    [StructLayout(LayoutKind.Sequential)]
    struct NativeSize
    {
        public int cx;
        public int cy;
        public NativeSize(int x, int y) { cx = x; cy = y; }
    }

    [ComImport, Guid("bcc18b79-ba16-442f-80c4-8a59c30c463b"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IShellItemImageFactory
    {
        [PreserveSig] int GetImage(NativeSize size, int flags, out IntPtr phbm);
    }

    // Shell file operation: menghapus item MTP sama seperti tombol Delete di Explorer.
    [ComImport, Guid("947aab5f-0a5c-4c13-b4d6-4bf7836fc9f8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IFileOperation
    {
        [PreserveSig] int Advise(IntPtr pfops, out uint pdwCookie);
        [PreserveSig] int Unadvise(uint dwCookie);
        [PreserveSig] int SetOperationFlags(uint dwOperationFlags);
        [PreserveSig] int SetProgressMessage([MarshalAs(UnmanagedType.LPWStr)] string pszMessage);
        [PreserveSig] int SetProgressDialog(IntPtr popd);
        [PreserveSig] int SetProperties(IntPtr pproparray);
        [PreserveSig] int SetOwnerWindow(IntPtr hwndOwner);
        [PreserveSig] int ApplyPropertiesToItem(IShellItem psiItem);
        [PreserveSig] int ApplyPropertiesToItems(IntPtr punkItems);
        [PreserveSig] int RenameItem(IShellItem psiItem, [MarshalAs(UnmanagedType.LPWStr)] string pszNewName, IntPtr pfopsItem);
        [PreserveSig] int RenameItems(IntPtr pUnkItems, [MarshalAs(UnmanagedType.LPWStr)] string pszNewName);
        [PreserveSig] int MoveItem(IShellItem psiItem, IShellItem psiDestinationFolder, [MarshalAs(UnmanagedType.LPWStr)] string pszNewName, IntPtr pfopsItem);
        [PreserveSig] int MoveItems(IntPtr punkItems, IShellItem psiDestinationFolder);
        [PreserveSig] int CopyItem(IShellItem psiItem, IShellItem psiDestinationFolder, [MarshalAs(UnmanagedType.LPWStr)] string pszCopyName, IntPtr pfopsItem);
        [PreserveSig] int CopyItems(IntPtr punkItems, IShellItem psiDestinationFolder);
        [PreserveSig] int DeleteItem(IShellItem psiItem, IntPtr pfopsItem);
        [PreserveSig] int DeleteItems(IntPtr punkItems);
        [PreserveSig] int NewItem(IShellItem psiDestinationFolder, uint dwFileAttributes, [MarshalAs(UnmanagedType.LPWStr)] string pszName, [MarshalAs(UnmanagedType.LPWStr)] string pszTemplateName, IntPtr pfopsItem);
        [PreserveSig] int PerformOperations();
        [PreserveSig] int GetAnyOperationsAborted(out int pfAnyOperationsAborted);
    }

    static class Native
    {
        [DllImport("gdi32.dll")]
        public static extern bool DeleteObject(IntPtr hObject);

        [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = true)]
        public static extern int SHCreateItemFromParsingName(string pszPath, IntPtr pbc, [In] ref Guid riid, out IShellItem ppv);
    }

    static class Program
    {
        const string ThisPc = "::{20D04FE0-3AEA-1069-A2D8-08002B30309D}";
        const uint SIGDN_NORMALDISPLAY = 0;
        const uint SIGDN_DESKTOPABSOLUTEPARSING = 0x80028000;
        const uint SFGAO_FOLDER = 0x20000000;
        const uint SFGAO_STREAM = 0x00400000;

        static Guid IID_IShellItem = new Guid("43826d1e-e718-42ee-bc55-a1e261c37bfe");
        static Guid IID_IShellItem2 = new Guid("7e9fb0d3-919f-4307-ab2e-9b1860310c93");
        static Guid IID_IEnumShellItems = new Guid("70629033-e363-4a28-a567-0db78006e6d7");
        static Guid IID_IStream = new Guid("0000000c-0000-0000-C000-000000000046");
        static Guid BHID_EnumItems = new Guid("94f60519-2850-4924-aa5a-d15e84868039");
        static Guid BHID_Stream = new Guid("1cebb3ab-7c10-499a-a417-92ca16c4cb83");
        static Guid ClsidFileOperation = new Guid("3ad05575-8857-4850-9277-11b85bdb8e09");
        // FOF_SILENT | FOF_NOCONFIRMATION | FOF_NOCONFIRMMKDIR | FOF_NOERRORUI
        const uint FileOperationFlags = 0x0004 | 0x0010 | 0x0200 | 0x0400;
        static PropertyKey PKEY_Size = new PropertyKey(new Guid("B725F130-47EF-101A-A5F1-02608C9EEBAC"), 12);
        // Nama file lengkap dengan ekstensi; nama tampilan bisa tanpa ekstensi bila Explorer menyembunyikannya.
        static PropertyKey PKEY_FileName = new PropertyKey(new Guid("41CF5AE0-F75A-4806-BD87-59C7D9248EB9"), 100);
        static PropertyKey PKEY_DateModified = new PropertyKey(new Guid("B725F130-47EF-101A-A5F1-02608C9EEBAC"), 14);
        static PropertyKey PKEY_DateCreated = new PropertyKey(new Guid("B725F130-47EF-101A-A5F1-02608C9EEBAC"), 15);

        [STAThread]
        static int Main(string[] args)
        {
            Console.OutputEncoding = new UTF8Encoding(false);
            try
            {
                if (args.Length == 1 && args[0] == "devices") { Devices(); return 0; }
                if (args.Length == 2 && args[0] == "list") { List(args[1]); return 0; }
                if (args.Length == 3 && args[0] == "copy") { Copy(Resolve(args[1]), args[2], -1); return 0; }
                if (args.Length == 1 && args[0] == "copy-batch") { CopyBatch(); return 0; }
                if (args.Length == 1 && args[0] == "thumbs") { Thumbs(); return 0; }
                if (args.Length == 1 && args[0] == "delete-batch") { DeleteBatch(); return 0; }
                if (args.Length == 2 && args[0] == "media") { Media(args[1], MediaRoots, MediaExtensions); return 0; }
                if (args.Length == 3 && args[0] == "media") { Media(args[1], args[2].Split(new[] { ',' }, StringSplitOptions.RemoveEmptyEntries), BackupExtensions); return 0; }
                if (args.Length == 2 && args[0] == "info") { Info(args[1]); return 0; }
                Fail("Perintah tidak dikenal. Pakai: devices | list <id> | copy <id> <tujuan> | copy-batch | delete-batch | thumbs | media <id> | info <id>");
                return 2;
            }
            catch (Exception ex)
            {
                Fail(ex.Message);
                return 1;
            }
        }

        // ------------------------------------------------------------------

        static void Devices()
        {
            var sb = new StringBuilder("[");
            bool first = true;
            foreach (var item in Children(Open(ThisPc)))
            {
                string id = Name(item, SIGDN_DESKTOPABSOLUTEPARSING);
                // Perangkat WPD/MTP punya parsing name berisi path perangkat "\\?\usb#...".
                if (id == null || id.IndexOf("\\\\?\\", StringComparison.Ordinal) < 0) continue;
                if (!first) sb.Append(',');
                first = false;
                sb.Append("{\"id\":").Append(Json(id)).Append(",\"name\":").Append(Json(Name(item, SIGDN_NORMALDISPLAY))).Append('}');
            }
            sb.Append(']');
            Console.WriteLine(sb.ToString());
        }

        static void List(string id)
        {
            var sb = new StringBuilder("[");
            bool first = true;
            foreach (var item in Children(Resolve(id)))
            {
                if (!first) sb.Append(',');
                first = false;
                AppendEntry(sb, item, IsFolder(item), null);
            }
            sb.Append(']');
            Console.WriteLine(sb.ToString());
        }

        static bool IsFolder(IShellItem item)
        {
            uint attrs;
            item.GetAttributes(SFGAO_FOLDER | SFGAO_STREAM, out attrs);
            return (attrs & SFGAO_FOLDER) != 0 && (attrs & SFGAO_STREAM) == 0;
        }

        /** Objek JSON satu entri (format sama dengan `list`), plus "folder" bila diisi. */
        static void AppendEntry(StringBuilder sb, IShellItem item, bool isFolder, string folder)
        {
            long size = -1;
            long modified = -1;
            long created = -1;
            var item2 = item as IShellItem2;
            if (item2 != null)
            {
                ulong s;
                if (!isFolder && item2.GetUInt64(ref PKEY_Size, out s) == 0) size = (long)s;
                System.Runtime.InteropServices.ComTypes.FILETIME ft;
                if (item2.GetFileTime(ref PKEY_DateModified, out ft) == 0) modified = ToUnixMs(ft);
                if (item2.GetFileTime(ref PKEY_DateCreated, out ft) == 0) created = ToUnixMs(ft);
            }
            sb.Append("{\"id\":").Append(Json(Name(item, SIGDN_DESKTOPABSOLUTEPARSING)))
                .Append(",\"name\":").Append(Json(FileName(item2, isFolder) ?? Name(item, SIGDN_NORMALDISPLAY)))
                .Append(",\"isFolder\":").Append(isFolder ? "true" : "false")
                .Append(",\"size\":").Append(size)
                .Append(",\"modified\":").Append(modified)
                .Append(",\"created\":").Append(created);
            if (folder != null) sb.Append(",\"folder\":").Append(Json(folder));
            sb.Append('}');
        }

        // ------------------------------------------------------------------
        // Galeri: pindai folder media umum di tiap penyimpanan HP dalam satu proses.

        static readonly string[] MediaRoots = { "DCIM", "Pictures", "Movies" };
        static readonly HashSet<string> MediaExtensions = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        {
            "jpg", "jpeg", "png", "gif", "webp", "bmp", "heic", "heif", "avif",
            "mp4", "mkv", "mov", "avi", "webm", "3gp", "m4v",
        };
        // Backup ikut menyalin audio (musik, rekaman), sama seperti backup mode cepat.
        static readonly HashSet<string> BackupExtensions = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        {
            "jpg", "jpeg", "png", "gif", "webp", "bmp", "heic", "heif", "avif",
            "mp4", "mkv", "mov", "avi", "webm", "3gp", "m4v",
            "mp3", "m4a", "aac", "wav", "flac", "ogg", "opus", "amr", "mid", "midi",
        };
        const int MaxMediaDepth = 12;

        /**
         * Hasil per baris stdout:
         *   {"type":"storages","count":N,"names":[...]}   (0 = HP masih "Hanya mengisi daya")
         *   {"type":"folder","path":...}    (folder yang sedang dibaca)
         *   {"type":"item", ...entri, "folder":...}
         *   {"type":"done"}
         * Folder tersembunyi (".thumbnails") dan folder ber-.nomedia dilewati, sama seperti galeri Android.
         */
        static void Media(string deviceId, string[] roots, HashSet<string> extensions)
        {
            var storages = new List<IShellItem>();
            foreach (var child in Children(Resolve(deviceId)))
                if (IsFolder(child)) storages.Add(child);
            var names = new StringBuilder();
            foreach (var storage in storages)
            {
                if (names.Length > 0) names.Append(',');
                names.Append(Json(Name(storage, SIGDN_NORMALDISPLAY) ?? "Penyimpanan"));
            }
            Console.WriteLine("{\"type\":\"storages\",\"count\":" + storages.Count + ",\"names\":[" + names + "]}");

            foreach (var storage in storages)
            {
                string storageName = Name(storage, SIGDN_NORMALDISPLAY) ?? "Penyimpanan";
                List<IShellItem> top;
                try { top = new List<IShellItem>(Children(storage)); }
                catch (Exception) { continue; }
                foreach (string root in roots)
                {
                    foreach (var folder in top)
                    {
                        string name = Name(folder, SIGDN_NORMALDISPLAY);
                        if (name == null || !name.Equals(root, StringComparison.OrdinalIgnoreCase) || !IsFolder(folder)) continue;
                        ScanMediaFolder(folder, storageName + "/" + name, 0, extensions);
                    }
                }
            }
            Console.WriteLine("{\"type\":\"done\"}");
        }

        // ------------------------------------------------------------------
        // Info perangkat: properti WPD yang disediakan Shell untuk HP dan tiap penyimpanannya.

        static readonly Guid WpdDevice = new Guid("26D4979A-E643-4626-9E2B-736DC0C92FDC");
        static readonly Guid WpdStorage = new Guid("01A3057A-74D6-4E80-BEA7-DC4C212CE50A");

        static string StringProp(IShellItem2 item, Guid fmtid, uint pid)
        {
            if (item == null) return null;
            var key = new PropertyKey(fmtid, pid);
            IntPtr p;
            if (item.GetString(ref key, out p) != 0 || p == IntPtr.Zero) return null;
            try { var value = Marshal.PtrToStringUni(p); return string.IsNullOrEmpty(value) ? null : value; }
            finally { Marshal.FreeCoTaskMem(p); }
        }

        static long UIntProp(IShellItem2 item, Guid fmtid, uint pid)
        {
            if (item == null) return -1;
            var key = new PropertyKey(fmtid, pid);
            ulong big;
            if (item.GetUInt64(ref key, out big) == 0) return (long)big;
            uint small;
            if (item.GetUInt32(ref key, out small) == 0) return small;
            return -1;
        }

        static void Info(string deviceId)
        {
            var device = Resolve(deviceId);
            var d = device as IShellItem2;
            var sb = new StringBuilder();
            sb.Append("{\"name\":").Append(Json(StringProp(d, WpdDevice, 12) ?? Name(device, SIGDN_NORMALDISPLAY)))
                .Append(",\"manufacturer\":").Append(Json(StringProp(d, WpdDevice, 7)))
                .Append(",\"model\":").Append(Json(StringProp(d, WpdDevice, 8)))
                .Append(",\"serial\":").Append(Json(StringProp(d, WpdDevice, 9)))
                .Append(",\"firmware\":").Append(Json(StringProp(d, WpdDevice, 3)))
                .Append(",\"protocol\":").Append(Json(StringProp(d, WpdDevice, 6)))
                .Append(",\"batteryLevel\":").Append(UIntProp(d, WpdDevice, 4))
                .Append(",\"powerSource\":").Append(UIntProp(d, WpdDevice, 5))
                .Append(",\"storages\":[");
            bool first = true;
            foreach (var storage in Children(device))
            {
                if (!IsFolder(storage)) continue;
                var s2 = storage as IShellItem2;
                if (!first) sb.Append(',');
                first = false;
                sb.Append("{\"name\":").Append(Json(StringProp(s2, WpdStorage, 7) ?? Name(storage, SIGDN_NORMALDISPLAY)))
                    .Append(",\"fileSystem\":").Append(Json(StringProp(s2, WpdStorage, 3)))
                    .Append(",\"capacity\":").Append(UIntProp(s2, WpdStorage, 4))
                    .Append(",\"free\":").Append(UIntProp(s2, WpdStorage, 5))
                    .Append('}');
            }
            sb.Append("]}");
            Console.WriteLine(sb.ToString());
        }

        static void ScanMediaFolder(IShellItem folder, string path, int depth, HashSet<string> extensions)
        {
            if (depth > MaxMediaDepth) return;
            Console.WriteLine("{\"type\":\"folder\",\"path\":" + Json(path) + "}");
            List<IShellItem> children;
            try { children = new List<IShellItem>(Children(folder)); }
            catch (Exception) { return; } // folder tidak bisa dibaca: lewati, lanjut folder lain

            var files = new List<IShellItem>();
            var folders = new List<KeyValuePair<string, IShellItem>>();
            foreach (var child in children)
            {
                if (IsFolder(child))
                {
                    string name = Name(child, SIGDN_NORMALDISPLAY);
                    if (!string.IsNullOrEmpty(name) && name[0] != '.') folders.Add(new KeyValuePair<string, IShellItem>(name, child));
                    continue;
                }
                string fileName = FileName(child as IShellItem2, false) ?? Name(child, SIGDN_NORMALDISPLAY) ?? "";
                if (fileName.Equals(".nomedia", StringComparison.OrdinalIgnoreCase)) return;
                if (fileName.Length > 0 && fileName[0] == '.') continue;
                int dot = fileName.LastIndexOf('.');
                if (dot < 0 || !extensions.Contains(fileName.Substring(dot + 1))) continue;
                files.Add(child);
            }

            var sb = new StringBuilder();
            foreach (var file in files)
            {
                sb.Length = 0;
                sb.Append("{\"type\":\"item\",\"entry\":");
                AppendEntry(sb, file, false, path);
                sb.Append('}');
                Console.WriteLine(sb.ToString());
            }
            foreach (var pair in folders) ScanMediaFolder(pair.Value, path + "/" + pair.Key, depth + 1, extensions);
        }

        /**
         * Salin banyak file dalam satu proses. Tiap baris stdin: "<id>\t<tujuan>"; selesai saat stdin ditutup.
         * Hasil penelusuran folder disimpan selama proses hidup, jadi file sefolder tidak menelusuri ulang.
         */
        static void CopyBatch()
        {
            Console.InputEncoding = new UTF8Encoding(false);
            string line;
            int index = 0;
            while ((line = Console.In.ReadLine()) != null)
            {
                if (line.Length == 0) continue;
                int tab = line.IndexOf('\t');
                if (tab <= 0) { index++; continue; }
                try
                {
                    Copy(Resolve(line.Substring(0, tab)), line.Substring(tab + 1), index);
                }
                catch (Exception ex)
                {
                    Console.WriteLine("{\"type\":\"fileError\",\"index\":" + index + ",\"message\":" + Json(ex.Message) + "}");
                }
                index++;
            }
        }

        /**
         * Pekerja thumbnail. Tiap baris stdin: "<token>\t<ukuran>\t<file tujuan>\t<id>"; hasil per baris stdout:
         * {"type":"thumb","token":...,"ok":true|false}. Thumbnail diminta ke Windows (sama seperti Explorer).
         */
        static void Thumbs()
        {
            Console.InputEncoding = new UTF8Encoding(false);
            string line;
            while ((line = Console.In.ReadLine()) != null)
            {
                if (line.Length == 0) continue;
                var parts = line.Split(new[] { '\t' }, 4);
                if (parts.Length < 4) continue;
                string token = parts[0];
                bool ok = false;
                string message = null;
                try
                {
                    int size = int.Parse(parts[1]);
                    var factory = Resolve(parts[3]) as IShellItemImageFactory;
                    if (factory == null) throw new IOException("Thumbnail tidak didukung.");
                    IntPtr hbm;
                    // SIIGBF_BIGGERSIZEOK (0x1) | SIIGBF_THUMBNAILONLY (0x8): hanya thumbnail asli, bukan ikon generik.
                    int hr = factory.GetImage(new NativeSize(size, size), 0x1 | 0x8, out hbm);
                    if (hr != 0 || hbm == IntPtr.Zero) throw new IOException("Tidak ada thumbnail (0x" + hr.ToString("X8") + ").");
                    try
                    {
                        using (var bmp = System.Drawing.Image.FromHbitmap(hbm))
                        {
                            bmp.Save(parts[2], System.Drawing.Imaging.ImageFormat.Jpeg);
                        }
                    }
                    finally { Native.DeleteObject(hbm); }
                    ok = true;
                }
                catch (Exception ex) { message = ex.Message; }
                Console.WriteLine("{\"type\":\"thumb\",\"token\":" + Json(token) + ",\"ok\":" + (ok ? "true" : "false") +
                    (message != null ? ",\"message\":" + Json(message) : "") + "}");
            }
        }

        /**
         * Hapus banyak item dalam satu proses. Tiap baris stdin: "<id>"; hasil per item:
         * {"type":"done","index":N} atau {"type":"fileError","index":N,"message":...}, lalu allDone.
         */
        static void DeleteBatch()
        {
            Console.InputEncoding = new UTF8Encoding(false);
            string line;
            int index = 0;
            while ((line = Console.In.ReadLine()) != null)
            {
                if (line.Length == 0) continue;
                try
                {
                    DeleteOne(Resolve(line));
                    Console.WriteLine("{\"type\":\"done\",\"index\":" + index + "}");
                }
                catch (Exception ex)
                {
                    Console.WriteLine("{\"type\":\"fileError\",\"index\":" + index + ",\"message\":" + Json(ex.Message) + "}");
                }
                index++;
            }
            Console.WriteLine("{\"type\":\"allDone\"}");
        }

        static void DeleteOne(IShellItem item)
        {
            var op = (IFileOperation)Activator.CreateInstance(Type.GetTypeFromCLSID(ClsidFileOperation));
            try
            {
                CheckHr(op.SetOperationFlags(FileOperationFlags), "Gagal menyiapkan penghapusan");
                CheckHr(op.DeleteItem(item, IntPtr.Zero), "Gagal menghapus item");
                CheckHr(op.PerformOperations(), "Gagal menghapus item");
                int aborted;
                CheckHr(op.GetAnyOperationsAborted(out aborted), "Gagal menghapus item");
                if (aborted != 0) throw new IOException("Penghapusan dibatalkan.");
            }
            finally
            {
                Marshal.ReleaseComObject(op);
            }
        }

        static void CheckHr(int hr, string message)
        {
            if (hr != 0) throw new IOException(message + " (0x" + hr.ToString("X8") + "). Pastikan layar HP tidak terkunci.");
        }

        static void Copy(IShellItem item, string destination, int index)
        {
            string idx = index >= 0 ? ",\"index\":" + index : "";
            IntPtr ptr;
            int hr = item.BindToHandler(IntPtr.Zero, ref BHID_Stream, ref IID_IStream, out ptr);
            if (hr != 0) throw new IOException("Tidak bisa membuka file di HP (0x" + hr.ToString("X8") + ").");
            var stream = (IStream)Marshal.GetObjectForIUnknown(ptr);
            Marshal.Release(ptr);

            long total = -1;
            try
            {
                System.Runtime.InteropServices.ComTypes.STATSTG stat;
                stream.Stat(out stat, 1 /* STATFLAG_NONAME */);
                total = stat.cbSize;
            }
            catch (Exception) { }

            string part = destination + ".part";
            byte[] buffer = new byte[256 * 1024];
            IntPtr readPtr = Marshal.AllocHGlobal(4);
            long done = 0;
            var lastReport = DateTime.MinValue;
            try
            {
                using (var output = new FileStream(part, FileMode.Create, FileAccess.Write, FileShare.None, 1 << 20))
                {
                    while (true)
                    {
                        stream.Read(buffer, buffer.Length, readPtr);
                        int read = Marshal.ReadInt32(readPtr);
                        if (read <= 0) break;
                        output.Write(buffer, 0, read);
                        done += read;
                        if ((DateTime.UtcNow - lastReport).TotalMilliseconds >= 200)
                        {
                            lastReport = DateTime.UtcNow;
                            Console.WriteLine("{\"type\":\"progress\"" + idx + ",\"done\":" + done + ",\"total\":" + total + "}");
                        }
                    }
                }
            }
            finally
            {
                Marshal.FreeHGlobal(readPtr);
                Marshal.ReleaseComObject(stream);
            }
            if (File.Exists(destination)) File.Delete(destination);
            File.Move(part, destination);
            Console.WriteLine("{\"type\":\"done\"" + idx + ",\"bytes\":" + done + "}");
        }

        // ------------------------------------------------------------------

        static IShellItem Open(string parsingName)
        {
            IShellItem item;
            int hr = Native.SHCreateItemFromParsingName(parsingName, IntPtr.Zero, ref IID_IShellItem, out item);
            if (hr != 0 || item == null)
                throw new IOException("Item tidak ditemukan; HP mungkin dicabut atau terkunci (0x" + hr.ToString("X8") + ").");
            return item;
        }

        // Anak folder per parsing name induk; diisi sekali per proses.
        static readonly Dictionary<string, Dictionary<string, IShellItem>> childCache =
            new Dictionary<string, Dictionary<string, IShellItem>>(StringComparer.OrdinalIgnoreCase);

        static Dictionary<string, IShellItem> ChildMap(string parentId, IShellItem parent)
        {
            Dictionary<string, IShellItem> map;
            if (childCache.TryGetValue(parentId, out map)) return map;
            map = new Dictionary<string, IShellItem>(StringComparer.OrdinalIgnoreCase);
            foreach (var child in Children(parent))
            {
                string cid = Name(child, SIGDN_DESKTOPABSOLUTEPARSING);
                if (cid != null && !map.ContainsKey(cid)) map[cid] = child;
            }
            childCache[parentId] = map;
            return map;
        }

        /**
         * Buka item lewat parsing name. Item di dalam HP (MTP) tidak bisa dibuka langsung dengan
         * SHCreateItemFromParsingName (E_INVALIDARG), jadi ditelusuri dari akar perangkat per tingkat.
         */
        static IShellItem Resolve(string id)
        {
            IShellItem direct;
            if (Native.SHCreateItemFromParsingName(id, IntPtr.Zero, ref IID_IShellItem, out direct) == 0 && direct != null)
                return direct;

            var pcMap = ChildMap(ThisPc, Open(ThisPc));
            string rootId = null;
            IShellItem current = null;
            foreach (var pair in pcMap)
            {
                if (id.Length > pair.Key.Length && id.StartsWith(pair.Key, StringComparison.OrdinalIgnoreCase) && id[pair.Key.Length] == '\\')
                {
                    if (rootId == null || pair.Key.Length > rootId.Length) { rootId = pair.Key; current = pair.Value; }
                }
            }
            if (current == null)
                throw new IOException("Item tidak ditemukan; HP mungkin dicabut atau terkunci.");

            string currentId = rootId;
            string rest = id.Substring(rootId.Length + 1);
            while (rest.Length > 0)
            {
                var map = ChildMap(currentId, current);
                // Cocokkan anak terpanjang yang menjadi awalan sisa path (nama segmen bisa saja berisi "\").
                string bestId = null;
                foreach (var cid in map.Keys)
                {
                    if (!cid.StartsWith(currentId + "\\", StringComparison.OrdinalIgnoreCase)) continue;
                    string seg = cid.Substring(currentId.Length + 1);
                    if (rest.Equals(seg, StringComparison.OrdinalIgnoreCase) ||
                        (rest.StartsWith(seg + "\\", StringComparison.OrdinalIgnoreCase)))
                    {
                        if (bestId == null || cid.Length > bestId.Length) bestId = cid;
                    }
                }
                if (bestId == null)
                    throw new IOException("File atau folder tidak ditemukan di HP; mungkin sudah dipindah atau dihapus.");
                current = map[bestId];
                rest = rest.Length > bestId.Length - currentId.Length - 1 ? rest.Substring(bestId.Length - currentId.Length) : "";
                currentId = bestId;
            }
            return current;
        }

        static IEnumerable<IShellItem> Children(IShellItem parent)
        {
            IntPtr ptr;
            int hr = parent.BindToHandler(IntPtr.Zero, ref BHID_EnumItems, ref IID_IEnumShellItems, out ptr);
            if (hr != 0) throw new IOException("Tidak bisa membaca isi folder. Buka kunci layar HP lalu coba lagi (0x" + hr.ToString("X8") + ").");
            var enumerator = (IEnumShellItems)Marshal.GetObjectForIUnknown(ptr);
            Marshal.Release(ptr);
            var result = new List<IShellItem>();
            while (true)
            {
                IShellItem child;
                uint fetched;
                if (enumerator.Next(1, out child, out fetched) != 0 || fetched == 0) break;
                result.Add(child);
            }
            return result;
        }

        static string FileName(IShellItem2 item, bool isFolder)
        {
            if (item == null || isFolder) return null;
            IntPtr p;
            if (item.GetString(ref PKEY_FileName, out p) != 0 || p == IntPtr.Zero) return null;
            try { var name = Marshal.PtrToStringUni(p); return string.IsNullOrEmpty(name) ? null : name; }
            finally { Marshal.FreeCoTaskMem(p); }
        }

        static string Name(IShellItem item, uint sigdn)
        {
            IntPtr p;
            if (item.GetDisplayName(sigdn, out p) != 0 || p == IntPtr.Zero) return null;
            try { return Marshal.PtrToStringUni(p); }
            finally { Marshal.FreeCoTaskMem(p); }
        }

        static long ToUnixMs(System.Runtime.InteropServices.ComTypes.FILETIME ft)
        {
            long ticks = ((long)(uint)ft.dwHighDateTime << 32) | (uint)ft.dwLowDateTime;
            if (ticks <= 0) return -1;
            try { return (long)(DateTime.FromFileTimeUtc(ticks) - new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc)).TotalMilliseconds; }
            catch (ArgumentOutOfRangeException) { return -1; }
        }

        static string Json(string value)
        {
            if (value == null) return "null";
            var sb = new StringBuilder("\"");
            foreach (char c in value)
            {
                switch (c)
                {
                    case '"': sb.Append("\\\""); break;
                    case '\\': sb.Append("\\\\"); break;
                    case '\n': sb.Append("\\n"); break;
                    case '\r': sb.Append("\\r"); break;
                    case '\t': sb.Append("\\t"); break;
                    default:
                        if (c < 0x20) sb.Append("\\u").Append(((int)c).ToString("x4"));
                        else sb.Append(c);
                        break;
                }
            }
            return sb.Append('"').ToString();
        }

        static void Fail(string message)
        {
            Console.WriteLine("{\"type\":\"error\",\"message\":" + Json(message) + "}");
        }
    }
}
