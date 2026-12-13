# Keep rules for release builds (minifyEnabled). Libraries ship their own
# rules (Retrofit, OkHttp, Gson, WorkManager, Firebase, Compose). This file
# covers the app's own classes that are read or written by reflection.

# Readable stack traces in crash reports. The mapping file maps names back.
-keepattributes SourceFile,LineNumberTable
-renamesourcefileattribute SourceFile

# Retrofit reads the service interfaces, their annotations and the generic
# return types at runtime.
-keepattributes Signature,InnerClasses,EnclosingMethod,*Annotation*

# Gson reads and writes these classes by field name. Saved copies must read
# back after an update, so the field names must not change: the sign-in file,
# the SMS filter settings, and SMS jobs queued in WorkManager. The
# constructors stay so Gson uses them and the Kotlin default values apply.
# Every class in dtos and models is read or written by Gson, so the whole
# packages are kept. Keep it that way: a new Gson class goes in one of them,
# or gets its own rule here. A rule that names a class that was renamed or
# moved matches nothing, and R8 does not warn.
-keep class com.vernu.sms.dtos.** { <fields>; <init>(...); }
# models also holds the filter rule enums, saved by constant name
-keep class com.vernu.sms.models.** { <fields>; <init>(...); }
-keep class com.vernu.sms.helpers.DeviceLinkSession { <fields>; <init>(...); }
-keep class com.vernu.sms.helpers.SimReport { <fields>; <init>(...); }
-keep class com.vernu.sms.helpers.SMSFilterHelper$FilterConfig { <fields>; <init>(...); }
-keep enum com.vernu.sms.helpers.SMSFilterHelper$FilterMode { <fields>; }

# The device log records exception class names. Keep them readable.
-keepnames class * extends java.lang.Throwable
