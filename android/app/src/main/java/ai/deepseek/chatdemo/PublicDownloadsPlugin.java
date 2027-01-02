package ai.deepseek.chatdemo;

import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.ContentValues;
import android.database.Cursor;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.Arrays;

/**
 * 将对话数据保存到公共“下载”目录，用户可以在系统文件管理器中查看和删除。
 * Android 10+ 通过 MediaStore 写入 Download/deepseek_chat/demo_dialog，
 * Android 8/9 直接写入公共下载目录并使用旧版存储权限。
 */
@CapacitorPlugin(name = "PublicDownloads")
public class PublicDownloadsPlugin extends Plugin {
    private static final String APP_FOLDER = "deepseek_chat/demo_dialog";
    private static final String[] FOLDERS = { "", "sessions", "files" };

    @PluginMethod
    public void getInfo(PluginCall call) {
        JSObject result = new JSObject();
        result.put("apiLevel", Build.VERSION.SDK_INT);
        result.put("path", Environment.DIRECTORY_DOWNLOADS + "/" + APP_FOLDER);
        result.put("relativePath", relativePath(""));
        call.resolve(result);
    }

    @PluginMethod
    public void listFiles(PluginCall call) {
        String folder = call.getString("folder", "");
        if (!isAllowedFolder(folder)) {
            call.reject("Invalid folder", "INVALID_FOLDER");
            return;
        }
        try {
            JSObject result = new JSObject();
            result.put("files", list(folder));
            call.resolve(result);
        } catch (Exception error) {
            call.reject("Unable to list files", error);
        }
    }

    @PluginMethod
    public void readFile(PluginCall call) {
        String folder = call.getString("folder", "");
        String name = call.getString("name");
        if (!isAllowedFolder(folder) || !isValidName(name)) {
            call.reject("Invalid file path", "INVALID_PATH");
            return;
        }
        try {
            byte[] bytes;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                Uri uri = findUri(folder, name);
                if (uri == null) {
                    call.reject("File not found", "NOT_FOUND");
                    return;
                }
                try (InputStream input = getContext().getContentResolver().openInputStream(uri)) {
                    if (input == null) {
                        throw new IOException("Unable to open file");
                    }
                    bytes = readAll(input);
                }
            } else {
                File file = new File(legacyDir(folder), name);
                if (!file.isFile()) {
                    call.reject("File not found", "NOT_FOUND");
                    return;
                }
                try (InputStream input = new FileInputStream(file)) {
                    bytes = readAll(input);
                }
            }
            JSObject result = new JSObject();
            result.put("data", Base64.encodeToString(bytes, Base64.NO_WRAP));
            call.resolve(result);
        } catch (Exception error) {
            call.reject("Unable to read file", error);
        }
    }

    @PluginMethod
    public void writeFile(PluginCall call) {
        String folder = call.getString("folder", "");
        String name = call.getString("name");
        String data = call.getString("data");
        String mimeType = call.getString("mimeType", "application/octet-stream");
        if (!isAllowedFolder(folder) || !isValidName(name)) {
            call.reject("Invalid file path", "INVALID_PATH");
            return;
        }
        if (data == null) {
            call.reject("Missing data", "INVALID_DATA");
            return;
        }
        try {
            byte[] bytes = Base64.decode(data, Base64.DEFAULT);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                writeMediaStore(folder, name, bytes, mimeType);
            } else {
                writeLegacy(folder, name, bytes, mimeType);
            }
            call.resolve();
        } catch (Exception error) {
            call.reject("Unable to write file", error);
        }
    }

    @PluginMethod
    public void deleteFile(PluginCall call) {
        String folder = call.getString("folder", "");
        String name = call.getString("name");
        if (!isAllowedFolder(folder) || !isValidName(name)) {
            call.reject("Invalid file path", "INVALID_PATH");
            return;
        }
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                Uri uri = findUri(folder, name);
                if (uri != null) {
                    getContext().getContentResolver().delete(uri, null, null);
                }
            } else {
                File file = new File(legacyDir(folder), name);
                if (file.isFile() && !file.delete()) {
                    throw new IOException("Unable to delete file");
                }
            }
            call.resolve();
        } catch (Exception error) {
            call.reject("Unable to delete file", error);
        }
    }

    private JSArray list(String folder) throws Exception {
        JSArray files = new JSArray();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ContentResolver resolver = getContext().getContentResolver();
            Uri collection = MediaStore.Downloads.EXTERNAL_CONTENT_URI;
            String[] projection = {
                MediaStore.MediaColumns._ID,
                MediaStore.MediaColumns.DISPLAY_NAME,
                MediaStore.MediaColumns.SIZE,
                MediaStore.MediaColumns.DATE_MODIFIED,
            };
            String selection = MediaStore.MediaColumns.RELATIVE_PATH + "=?";
            String[] args = { relativePath(folder) };
            String order = MediaStore.MediaColumns.DATE_MODIFIED + " DESC";
            try (Cursor cursor = resolver.query(collection, projection, selection, args, order)) {
                if (cursor != null) {
                    int nameColumn = cursor.getColumnIndexOrThrow(MediaStore.MediaColumns.DISPLAY_NAME);
                    int sizeColumn = cursor.getColumnIndexOrThrow(MediaStore.MediaColumns.SIZE);
                    int modifiedColumn = cursor.getColumnIndexOrThrow(MediaStore.MediaColumns.DATE_MODIFIED);
                    while (cursor.moveToNext()) {
                        JSObject item = new JSObject();
                        item.put("name", cursor.getString(nameColumn));
                        item.put("size", cursor.getLong(sizeColumn));
                        item.put("modifiedAt", cursor.getLong(modifiedColumn) * 1000L);
                        files.put(item);
                    }
                }
            }
        } else {
            File[] entries = legacyDir(folder).listFiles();
            if (entries != null) {
                Arrays.sort(entries, (a, b) -> Long.compare(b.lastModified(), a.lastModified()));
                for (File entry : entries) {
                    if (!entry.isFile()) {
                        continue;
                    }
                    JSObject item = new JSObject();
                    item.put("name", entry.getName());
                    item.put("size", entry.length());
                    item.put("modifiedAt", entry.lastModified());
                    files.put(item);
                }
            }
        }
        return files;
    }

    private void writeMediaStore(String folder, String name, byte[] bytes, String mimeType)
        throws IOException {
        ContentResolver resolver = getContext().getContentResolver();
        Uri collection = MediaStore.Downloads.EXTERNAL_CONTENT_URI;
        Uri uri = findUri(folder, name);
        boolean created = false;
        ContentValues values = new ContentValues();
        if (uri == null) {
            values.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
            values.put(MediaStore.MediaColumns.MIME_TYPE, mimeType);
            values.put(MediaStore.MediaColumns.RELATIVE_PATH, relativePath(folder));
            values.put(MediaStore.MediaColumns.IS_PENDING, 1);
            uri = resolver.insert(collection, values);
            if (uri == null) {
                throw new IOException("Unable to create file");
            }
            created = true;
        } else {
            values.put(MediaStore.MediaColumns.IS_PENDING, 1);
            resolver.update(uri, values, null, null);
        }
        try (OutputStream output = resolver.openOutputStream(uri, "wt")) {
            if (output == null) {
                throw new IOException("Unable to open file for writing");
            }
            output.write(bytes);
            output.flush();
        } catch (IOException error) {
            if (created) {
                resolver.delete(uri, null, null);
            }
            throw error;
        }
        ContentValues visible = new ContentValues();
        visible.put(MediaStore.MediaColumns.IS_PENDING, 0);
        resolver.update(uri, visible, null, null);
        MediaScannerConnection.scanFile(getContext(), new String[] { absolutePath(folder, name) }, null, null);
    }

    private void writeLegacy(String folder, String name, byte[] bytes, String mimeType)
        throws IOException {
        File dir = legacyDir(folder);
        if (!dir.isDirectory() && !dir.mkdirs()) {
            throw new IOException("Unable to create downloads directory");
        }
        File target = new File(dir, name);
        File temp = new File(dir, name + ".tmp");
        try (FileOutputStream output = new FileOutputStream(temp)) {
            output.write(bytes);
            output.flush();
            output.getFD().sync();
        }
        if (target.exists() && !target.delete()) {
            temp.delete();
            throw new IOException("Unable to replace file");
        }
        if (!temp.renameTo(target)) {
            temp.delete();
            throw new IOException("Unable to finalize file");
        }
        MediaScannerConnection.scanFile(
            getContext(),
            new String[] { target.getAbsolutePath() },
            new String[] { mimeType },
            null
        );
    }

    private Uri findUri(String folder, String name) {
        ContentResolver resolver = getContext().getContentResolver();
        Uri collection = MediaStore.Downloads.EXTERNAL_CONTENT_URI;
        String[] projection = { MediaStore.MediaColumns._ID };
        String selection =
            MediaStore.MediaColumns.RELATIVE_PATH + "=? AND " + MediaStore.MediaColumns.DISPLAY_NAME + "=?";
        String[] args = { relativePath(folder), name };
        try (Cursor cursor = resolver.query(collection, projection, selection, args, null)) {
            if (cursor != null && cursor.moveToFirst()) {
                long id = cursor.getLong(cursor.getColumnIndexOrThrow(MediaStore.MediaColumns._ID));
                return ContentUris.withAppendedId(collection, id);
            }
        }
        return null;
    }

    private String relativePath(String folder) {
        return Environment.DIRECTORY_DOWNLOADS + "/" + APP_FOLDER + "/" + (folder.isEmpty() ? "" : folder + "/");
    }

    private String absolutePath(String folder, String name) {
        return new File(legacyDir(folder), name).getAbsolutePath();
    }

    private File legacyDir(String folder) {
        File base = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), APP_FOLDER);
        return folder.isEmpty() ? base : new File(base, folder);
    }

    private boolean isAllowedFolder(String folder) {
        if (folder == null) {
            return false;
        }
        for (String allowed : FOLDERS) {
            if (allowed.equals(folder)) {
                return true;
            }
        }
        return false;
    }

    private boolean isValidName(String name) {
        return name != null
            && !name.isEmpty()
            && !name.equals(".")
            && !name.equals("..")
            && !name.contains("/")
            && !name.contains("\\")
            && name.indexOf('\0') < 0;
    }

    private byte[] readAll(InputStream input) throws IOException {
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        byte[] buffer = new byte[8192];
        int count;
        while ((count = input.read(buffer)) >= 0) {
            output.write(buffer, 0, count);
        }
        return output.toByteArray();
    }
}
