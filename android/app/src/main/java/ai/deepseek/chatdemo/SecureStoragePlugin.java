package ai.deepseek.chatdemo;

import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

@CapacitorPlugin(name = "SecureStorage")
public class SecureStoragePlugin extends Plugin {
    private static final String KEY_ALIAS = "deepseek-chat-api-config-v1";
    private static final int GCM_TAG_LENGTH = 128;
    private static final int IV_LENGTH = 12;

    @PluginMethod
    public void encrypt(PluginCall call) {
        String value = call.getString("value");
        if (value == null) {
            call.reject("Missing value");
            return;
        }
        try {
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKey());
            byte[] encrypted = cipher.doFinal(value.getBytes(StandardCharsets.UTF_8));
            byte[] iv = cipher.getIV();
            ByteBuffer output = ByteBuffer.allocate(1 + iv.length + encrypted.length);
            output.put((byte) iv.length).put(iv).put(encrypted);
            resolve(call, Base64.encodeToString(output.array(), Base64.NO_WRAP));
        } catch (Exception error) {
            call.reject("Unable to encrypt local API configuration", error);
        }
    }

    @PluginMethod
    public void decrypt(PluginCall call) {
        String value = call.getString("value");
        if (value == null) {
            call.reject("Missing value");
            return;
        }
        try {
            byte[] encoded = Base64.decode(value, Base64.NO_WRAP);
            ByteBuffer input = ByteBuffer.wrap(encoded);
            int ivLength = Byte.toUnsignedInt(input.get());
            if (ivLength != IV_LENGTH || input.remaining() <= ivLength) {
                throw new IllegalArgumentException("Invalid encrypted configuration");
            }
            byte[] iv = new byte[ivLength];
            input.get(iv);
            byte[] encrypted = new byte[input.remaining()];
            input.get(encrypted);
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(
                Cipher.DECRYPT_MODE,
                getOrCreateKey(),
                new GCMParameterSpec(GCM_TAG_LENGTH, iv)
            );
            resolve(call, new String(cipher.doFinal(encrypted), StandardCharsets.UTF_8));
        } catch (Exception error) {
            call.reject("Unable to decrypt local API configuration", error);
        }
    }

    private SecretKey getOrCreateKey() throws Exception {
        KeyStore keyStore = KeyStore.getInstance("AndroidKeyStore");
        keyStore.load(null);
        java.security.Key existing = keyStore.getKey(KEY_ALIAS, null);
        if (existing instanceof SecretKey) {
            return (SecretKey) existing;
        }
        KeyGenerator generator = KeyGenerator.getInstance(
            KeyProperties.KEY_ALGORITHM_AES,
            "AndroidKeyStore"
        );
        generator.init(
            new KeyGenParameterSpec.Builder(
                KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT
            )
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setRandomizedEncryptionRequired(true)
                .build()
        );
        return generator.generateKey();
    }

    private void resolve(PluginCall call, String value) {
        JSObject result = new JSObject();
        result.put("value", value);
        call.resolve(result);
    }
}
