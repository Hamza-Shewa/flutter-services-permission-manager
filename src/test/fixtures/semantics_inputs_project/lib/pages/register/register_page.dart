import 'package:flutter/material.dart';

import '../../widgets/otp_box.dart';

part 'components/submit_button.dart';

class RegisterPage extends StatelessWidget {
  const RegisterPage({super.key});

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        OtpBox(semanticsIdentifier: 'register.otp_box', useIOS: true, onChanged: (value) {}),
        _SubmitButton(onPressed: () {}),
      ],
    );
  }
}
