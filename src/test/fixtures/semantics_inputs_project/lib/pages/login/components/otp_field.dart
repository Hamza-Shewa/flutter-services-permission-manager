part of '../login_page.dart';

class _OtpField extends StatelessWidget {
  const _OtpField();

  @override
  Widget build(BuildContext context) {
    return Semantics(
      identifier: 'login.otp',
      child: _TapToFocusOtp(onChanged: (value) {}),
    );
  }
}

class _TapToFocusOtp extends StatefulWidget {
  const _TapToFocusOtp({required this.onChanged});

  final ValueChanged<String> onChanged;

  @override
  State<_TapToFocusOtp> createState() => _TapToFocusOtpState();
}

class _TapToFocusOtpState extends State<_TapToFocusOtp> {
  final FocusNode _focusNode = FocusNode();

  @override
  Widget build(BuildContext context) {
    return GestureDetector(
      behavior: HitTestBehavior.opaque,
      onTap: _focusNode.requestFocus,
      child: _buildPinField(),
    );
  }

  Widget _buildPinField() {
    return PinCodeTextField(
      appContext: context,
      length: 6,
      focusNode: _focusNode,
      onChanged: widget.onChanged,
    );
  }
}
