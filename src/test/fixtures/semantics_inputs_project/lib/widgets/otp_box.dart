import 'package:flutter/cupertino.dart';
import 'package:flutter/material.dart';

/// One logical OTP control: an iOS field or an Android field with a tap-anywhere surface.
class OtpBox extends StatelessWidget {
  const OtpBox({
    super.key,
    required this.semanticsIdentifier,
    required this.useIOS,
    required this.onChanged,
  });

  final String semanticsIdentifier;
  final bool useIOS;
  final ValueChanged<String> onChanged;

  @override
  Widget build(BuildContext context) {
    final focusNode = FocusNode();
    return Semantics(
      identifier: semanticsIdentifier,
      label: strings.verificationCode,
      textDirection: Directionality.of(context),
      child: useIOS
          ? CupertinoTextField(onChanged: onChanged)
          : GestureDetector(
              behavior: HitTestBehavior.opaque,
              onTap: focusNode.requestFocus,
              child: TextField(focusNode: focusNode, onChanged: onChanged),
            ),
    );
  }
}
